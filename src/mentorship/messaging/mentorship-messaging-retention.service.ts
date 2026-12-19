import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import { MessagingAccessPolicy, ThreadRecord } from './messaging-access.policy';
import { DAY_MS, FlagStatus, ThreadStatus } from './messaging.constants';
import {
  MessagingFlag,
  MessagingFlagDocument,
} from './schemas/messaging-flag.schema';
import {
  MessagingMessage,
  MessagingMessageDocument,
} from './schemas/messaging-message.schema';
import {
  MessagingThread,
  MessagingThreadDocument,
} from './schemas/messaging-thread.schema';

const RECONCILE_EVERY_MS = 15 * 60 * 1000;
const BATCH = 200;

/**
 * Background half of the closed-thread and retention policy.
 *
 * 1. reconcile: close open threads whose proposal/engagement is no longer
 *    active (requests also do this lazily; this covers idle threads), and
 *    stamp `retentionUntil` from the real closure time.
 * 2. purge: once `retentionUntil` passes, delete message content. Threads
 *    with an unreviewed flag are skipped so evidence is never purged before a
 *    moderator looks. Flag rows survive, with the reporter's free-text note
 *    cleared. Both steps are idempotent and safe to run concurrently.
 */
@Injectable()
export class MentorshipMessagingRetentionService {
  private readonly logger = new Logger(
    MentorshipMessagingRetentionService.name,
  );
  private running = false;

  constructor(
    @InjectModel(MessagingThread.name)
    private readonly threads: Model<MessagingThreadDocument>,
    @InjectModel(MessagingMessage.name)
    private readonly messages: Model<MessagingMessageDocument>,
    @InjectModel(MessagingFlag.name)
    private readonly flags: Model<MessagingFlagDocument>,
    private readonly access: MessagingAccessPolicy,
    private readonly telemetry: MentorshipTelemetry,
  ) {}

  @Interval('mentorship-messaging-retention', 5 * 60 * 1000)
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.reconcileOpenThreads();
      await this.purgeExpired();
    } catch (err) {
      this.telemetry.count('mentorship_messaging_sweep_errors_total');
      this.logger.error(`messaging sweep failed: ${(err as Error).name}`);
    } finally {
      this.running = false;
    }
  }

  async reconcileOpenThreads(
    now = new Date(),
  ): Promise<{ checked: number; closed: number }> {
    const stale = new Date(now.getTime() - RECONCILE_EVERY_MS);
    const due = await this.threads
      .find({
        status: ThreadStatus.OPEN,
        $or: [{ lastReconciledAt: null }, { lastReconciledAt: { $lt: stale } }],
      })
      .sort({ lastReconciledAt: 1 })
      .limit(BATCH)
      .lean<ThreadRecord[]>()
      .exec();

    let closed = 0;
    for (const thread of due) {
      const loaded = await this.access.loadScope(thread.proposalId, now);
      if (loaded && !loaded.scope.active) {
        const closedAt = loaded.scope.closedAt ?? now;
        const res = await this.threads
          .updateOne(
            { _id: thread._id, status: ThreadStatus.OPEN },
            {
              $set: {
                status: ThreadStatus.CLOSED,
                closedReason: loaded.scope.closeReason,
                closedAt,
                retentionUntil: new Date(
                  closedAt.getTime() +
                    this.access.settings.retentionDays * DAY_MS,
                ),
              },
            },
          )
          .exec();
        if (res.modifiedCount > 0) {
          closed += 1;
          this.telemetry.count('mentorship_messaging_threads_closed_total', {
            reason: String(loaded.scope.closeReason),
          });
        }
      } else {
        await this.threads
          .updateOne({ _id: thread._id }, { $set: { lastReconciledAt: now } })
          .exec();
      }
    }
    return { checked: due.length, closed };
  }

  async purgeExpired(
    now = new Date(),
  ): Promise<{ purged: number; skippedForOpenFlags: number }> {
    const due = await this.threads
      .find({
        status: ThreadStatus.CLOSED,
        purgedAt: null,
        retentionUntil: { $lte: now },
      })
      .limit(BATCH)
      .lean<ThreadRecord[]>()
      .exec();

    let purged = 0;
    let skipped = 0;
    for (const thread of due) {
      const tid = String(thread._id);
      if (await this.flags.exists({ threadId: tid, status: FlagStatus.OPEN })) {
        skipped += 1;
        continue;
      }
      const res = await this.messages.deleteMany({ threadId: tid }).exec();
      await this.flags
        .updateMany({ threadId: tid }, { $set: { note: null } })
        .exec();
      await this.threads
        .updateOne(
          { _id: thread._id, purgedAt: null },
          { $set: { purgedAt: now } },
        )
        .exec();
      purged += 1;
      this.telemetry.count(
        'mentorship_messaging_purged_messages_total',
        {},
        res.deletedCount ?? 0,
      );
    }
    if (skipped > 0)
      this.telemetry.count(
        'mentorship_messaging_purge_skipped_total',
        { reason: 'open_flag' },
        skipped,
      );
    return { purged, skippedForOpenFlags: skipped };
  }
}
