import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import {
  ErrorCode,
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
} from '../../common/errors';
import { Role } from '../../common/enums/role.enum';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import {
  DeliveryDecision,
  NotificationPreferencesService,
} from '../notification-preferences/notification-preferences.service';
import { NotificationChannel } from '../notification-preferences/notice-catalog';
import {
  CHANNEL_ADAPTERS,
  ChannelAdapter,
  DeliveryError,
  RecipientContact,
  RecipientDirectory,
} from './channel-adapters';
import type { NoticeIntent } from './lifecycle-event.mapper';
import {
  OUTBOX_CHANNELS,
  OutboxSettings,
  OutboxStatus,
  UNKNOWN_OUTCOME_POLICY,
  backoffMs,
  loadOutboxSettings,
} from './outbox.constants';
import {
  NotificationOutbox,
  NotificationOutboxDocument,
} from './schemas/notification-outbox.schema';
import {
  RenderedMessage,
  TemplateError,
  renderTemplate,
  validateParams,
} from './templates';

type Row = NotificationOutbox & { _id: Types.ObjectId };

/** Suppressions an operator may undo. A user's own opt-out is never overridden. */
const REQUEUEABLE_SUPPRESSIONS = new Set([
  'channel_unavailable',
  'email_unverified',
]);

export interface EnqueueResult {
  created: number;
  duplicates: number;
}

export interface DispatchSummary {
  claimed: number;
  sent: number;
  retried: number;
  deferred: number;
  suppressed: number;
  dead: number;
  recovered: number;
}

/**
 * MENTOR-103: reliable lifecycle notifications.
 *
 * Enqueueing is a local database write only, so a domain commit never waits
 * on a provider. Delivery happens later in `dispatchDue`:
 *  - one row per (event, recipient, channel) with a unique dedupe key;
 *  - rows are claimed with a lease, so several instances cooperate safely;
 *  - preferences are re-read at send time, so a change applies to waiting rows;
 *  - failures retry with backoff, then dead-letter; every transition is
 *    conditional on the lease, so a slow worker cannot overwrite a newer state;
 *  - an unknown outcome follows a per-channel policy (in-app retries because it
 *    is exactly-once; email dead-letters rather than risk a duplicate).
 *
 * Logs and metrics carry kinds, channels, ids and machine codes. Never
 * addresses, titles, bodies or provider messages.
 */
@Injectable()
export class LifecycleNotificationsService {
  private readonly logger = new Logger(LifecycleNotificationsService.name);
  readonly settings: OutboxSettings;
  private readonly adapters: Map<NotificationChannel, ChannelAdapter>;
  private readonly workerId = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

  constructor(
    @InjectModel(NotificationOutbox.name)
    private readonly outbox: Model<NotificationOutboxDocument>,
    private readonly preferences: NotificationPreferencesService,
    private readonly directory: RecipientDirectory,
    private readonly telemetry: MentorshipTelemetry,
    config: ConfigService,
    @Optional() @Inject(CHANNEL_ADAPTERS) adapters: ChannelAdapter[] = [],
  ) {
    this.settings = loadOutboxSettings(config);
    this.adapters = new Map((adapters ?? []).map((a) => [a.channel, a]));
  }

  // ── Enqueue ───────────────────────────────────────────────────────────────

  /**
   * Idempotent. Re-enqueueing the same event for the same recipient and
   * channel is a no-op. Never touches a provider and never throws for a
   * duplicate. Unknown kinds or bad params throw so a programming error is loud.
   */
  async enqueue(
    intent: NoticeIntent,
    now: Date = new Date(),
  ): Promise<EnqueueResult> {
    validateParams(intent.kind, intent.params);
    const result: EnqueueResult = { created: 0, duplicates: 0 };
    if (!this.settings.enqueueEnabled) return result;

    const channels = OUTBOX_CHANNELS.filter((c) => this.adapters.has(c));
    for (const recipientId of intent.recipients) {
      for (const channel of channels) {
        const dedupeKey = `${intent.eventKey}:${recipientId}:${channel}`;
        const res = await this.outbox
          .updateOne(
            { dedupeKey },
            {
              $setOnInsert: {
                dedupeKey,
                kind: intent.kind,
                recipientId,
                channel,
                params: intent.params,
                refs: intent.refs,
                status: OutboxStatus.PENDING,
                attempts: 0,
                nextAttemptAt: now,
                lockedUntil: null,
                lockOwner: null,
                sendStartedAt: null,
                sentAt: null,
                lastCode: null,
                requeueCount: 0,
              },
            },
            { upsert: true },
          )
          .exec();
        if (res.upsertedCount > 0) result.created += 1;
        else result.duplicates += 1;
      }
    }
    this.count('enqueued', intent.kind, undefined, result.created);
    if (result.duplicates > 0)
      this.count('duplicate', intent.kind, undefined, result.duplicates);
    return result;
  }

  // ── Dispatch ──────────────────────────────────────────────────────────────

  async dispatchDue(now: Date = new Date()): Promise<DispatchSummary> {
    const summary: DispatchSummary = {
      claimed: 0,
      sent: 0,
      retried: 0,
      deferred: 0,
      suppressed: 0,
      dead: 0,
      recovered: 0,
    };
    if (!this.settings.dispatchEnabled) return summary;

    summary.recovered = await this.recoverExpiredLeases(now, summary);

    for (let i = 0; i < this.settings.batchSize; i += 1) {
      const row = await this.claim(now);
      if (!row) break;
      summary.claimed += 1;
      const outcome = await this.process(row, now);
      summary[outcome] += 1;
    }
    return summary;
  }

  private claim(now: Date): Promise<Row | null> {
    return this.outbox
      .findOneAndUpdate(
        { status: OutboxStatus.PENDING, nextAttemptAt: { $lte: now } },
        {
          $set: {
            status: OutboxStatus.DISPATCHING,
            lockedUntil: new Date(now.getTime() + this.settings.leaseMs),
            lockOwner: this.workerId,
            sendStartedAt: null,
          },
          $inc: { attempts: 1 },
        },
        { new: true, sort: { nextAttemptAt: 1 } },
      )
      .lean<Row>()
      .exec();
  }

  /**
   * A worker that died holding a lease. If it had not started the provider
   * call, retrying is always safe. If it had, the outcome is unknown and the
   * channel policy decides.
   */
  private async recoverExpiredLeases(
    now: Date,
    summary: DispatchSummary,
  ): Promise<number> {
    const stuck = await this.outbox
      .find({ status: OutboxStatus.DISPATCHING, lockedUntil: { $lt: now } })
      .limit(this.settings.batchSize)
      .lean<Row[]>()
      .exec();
    let recovered = 0;
    for (const row of stuck) {
      const unknown =
        row.sendStartedAt !== null && row.sendStartedAt !== undefined;
      const retry = !unknown || UNKNOWN_OUTCOME_POLICY[row.channel] === 'retry';
      const filter = {
        _id: row._id,
        status: OutboxStatus.DISPATCHING,
        lockedUntil: { $lt: now },
      };
      const res = retry
        ? await this.outbox
            .updateOne(filter, {
              $set: {
                status: OutboxStatus.PENDING,
                nextAttemptAt: now,
                lockedUntil: null,
                lockOwner: null,
                sendStartedAt: null,
                lastCode: 'LEASE_EXPIRED',
              },
            })
            .exec()
        : await this.outbox
            .updateOne(filter, {
              $set: {
                status: OutboxStatus.DEAD,
                lockedUntil: null,
                lockOwner: null,
                lastCode: 'UNKNOWN_OUTCOME',
              },
            })
            .exec();
      if (res.modifiedCount > 0) {
        recovered += 1;
        if (retry)
          this.count('retry', row.kind, row.channel, 1, 'lease_expired');
        else {
          summary.dead += 1;
          this.dead(row, 'UNKNOWN_OUTCOME');
        }
      }
    }
    return recovered;
  }

  private async process(
    row: Row,
    now: Date,
  ): Promise<'sent' | 'retried' | 'deferred' | 'suppressed' | 'dead'> {
    // 1. Current preferences, not the ones at enqueue time.
    let decision: DeliveryDecision;
    try {
      decision = await this.preferences.resolveDelivery(
        row.recipientId,
        row.kind,
        now,
      );
    } catch {
      return this.fail(row, now, 'PREFERENCES_UNAVAILABLE', 'retryable');
    }
    if (decision.deferred?.channels.includes(row.channel)) {
      const until = decision.deferred.until;
      // A deferral is not a failed attempt: give the attempt back.
      await this.finish(row, {
        status: OutboxStatus.PENDING,
        nextAttemptAt: until,
        attempts: Math.max(0, row.attempts - 1),
        lastCode: 'DEFERRED_QUIET_HOURS',
      });
      this.count('deferred', row.kind, row.channel);
      return 'deferred';
    }
    if (!decision.channels.includes(row.channel)) {
      return this.suppress(row, 'user_opt_out');
    }

    // 2. Is there a working provider?
    const adapter = this.adapters.get(row.channel);
    if (!adapter || !adapter.isAvailable())
      return this.suppress(row, 'channel_unavailable');

    // 3. Render from allow-listed, closed-set params.
    let rendered: RenderedMessage;
    try {
      rendered = renderTemplate(
        row.kind,
        decision.locale,
        row.params,
        row.channel,
      );
    } catch (err) {
      const code =
        err instanceof TemplateError
          ? `TEMPLATE_${err.code}`
          : 'TEMPLATE_ERROR';
      return this.fail(row, now, code, 'permanent');
    }

    // 4. Address, for channels that need one.
    let to: string | undefined;
    if (adapter.needsAddress) {
      let contact: RecipientContact | null;
      try {
        contact = await this.directory.find(row.recipientId);
      } catch {
        return this.fail(row, now, 'DIRECTORY_UNAVAILABLE', 'retryable');
      }
      if (!contact)
        return this.fail(row, now, 'RECIPIENT_NOT_FOUND', 'permanent');
      if (!contact.emailVerified) return this.suppress(row, 'email_unverified');
      to = contact.email;
    }

    // 5. Record that the provider call is starting, then make it. Losing the lease here means stop.
    const started = await this.outbox
      .updateOne(
        {
          _id: row._id,
          status: OutboxStatus.DISPATCHING,
          lockOwner: this.workerId,
        },
        { $set: { sendStartedAt: new Date() } },
      )
      .exec();
    if (started.matchedCount === 0) return 'retried';

    try {
      await adapter.send({
        dedupeKey: row.dedupeKey,
        kind: row.kind,
        recipientId: row.recipientId,
        title: rendered.title,
        body: rendered.body,
        refs: row.refs,
        to,
      });
    } catch (err) {
      const e =
        err instanceof DeliveryError
          ? err
          : new DeliveryError('UNEXPECTED', 'unknown_outcome');
      return this.fail(row, now, e.code, e.kind);
    }

    await this.finish(row, {
      status: OutboxStatus.SENT,
      sentAt: new Date(),
      lastCode: null,
    });
    this.count('sent', row.kind, row.channel);
    return 'sent';
  }

  private async fail(
    row: Row,
    now: Date,
    code: string,
    kind: DeliveryError['kind'],
  ): Promise<'retried' | 'dead'> {
    if (kind === 'permanent') return this.toDead(row, code);
    if (
      kind === 'unknown_outcome' &&
      UNKNOWN_OUTCOME_POLICY[row.channel] === 'dead_letter'
    ) {
      return this.toDead(row, 'UNKNOWN_OUTCOME');
    }
    if (row.attempts >= this.settings.maxAttempts)
      return this.toDead(row, code);
    await this.finish(row, {
      status: OutboxStatus.PENDING,
      nextAttemptAt: new Date(
        now.getTime() + backoffMs(row.attempts, this.settings),
      ),
      lastCode: code,
    });
    this.count('retry', row.kind, row.channel, 1, code);
    return 'retried';
  }

  private async toDead(row: Row, code: string): Promise<'dead'> {
    await this.finish(row, { status: OutboxStatus.DEAD, lastCode: code });
    this.dead(row, code);
    return 'dead';
  }

  private async suppress(row: Row, reason: string): Promise<'suppressed'> {
    await this.finish(row, {
      status: OutboxStatus.SUPPRESSED,
      lastCode: reason,
    });
    this.count('suppressed', row.kind, row.channel, 1, reason);
    return 'suppressed';
  }

  /** Conditional on still holding the lease, so a worker whose lease was recovered cannot overwrite the newer state. */
  private finish(row: Row, set: Record<string, unknown>) {
    return this.outbox
      .updateOne(
        {
          _id: row._id,
          status: OutboxStatus.DISPATCHING,
          lockOwner: this.workerId,
        },
        {
          $set: {
            ...set,
            lockedUntil: null,
            lockOwner: null,
            sendStartedAt: null,
          },
        },
      )
      .exec();
  }

  private dead(row: Pick<Row, 'kind' | 'channel' | '_id'>, code: string): void {
    this.count('dead', row.kind, row.channel, 1, code);
    // Ids and a machine code only. This is the line an on-call engineer searches for.
    this.logger.error(
      `notification dead-lettered id=${String(row._id)} kind=${row.kind} channel=${row.channel} code=${code}`,
    );
  }

  private count(
    event: string,
    kind: string,
    channel?: string,
    n = 1,
    reason?: string,
  ): void {
    if (n <= 0) return;
    this.telemetry.count(
      'mentorship_notification_outbox_total',
      {
        event,
        kind,
        ...(channel ? { channel } : {}),
        ...(reason ? { reason } : {}),
      },
      n,
    );
  }

  // ── Operations (admin) ────────────────────────────────────────────────────

  async stats(
    actor: { userId: string; role?: string },
    now: Date = new Date(),
  ) {
    this.assertAdmin(actor);
    const byStatus: Record<string, number> = {};
    for (const s of Object.values(OutboxStatus))
      byStatus[s] = await this.outbox.countDocuments({ status: s }).exec();
    const oldest = await this.outbox
      .find({ status: OutboxStatus.PENDING })
      .sort({ nextAttemptAt: 1 })
      .limit(1)
      .lean<Row[]>()
      .exec();
    const lagSeconds = oldest[0]
      ? Math.max(
          0,
          Math.round(
            (now.getTime() - oldest[0].nextAttemptAt.getTime()) / 1000,
          ),
        )
      : 0;
    return {
      byStatus,
      oldestPendingLagSeconds: lagSeconds,
      dispatchEnabled: this.settings.dispatchEnabled,
      enqueueEnabled: this.settings.enqueueEnabled,
    };
  }

  async listDead(actor: { userId: string; role?: string }, limit = 50) {
    this.assertAdmin(actor);
    const rows = await this.outbox
      .find({ status: OutboxStatus.DEAD })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean<Row[]>()
      .exec();
    return {
      items: rows.map((r) => ({
        id: String(r._id),
        kind: r.kind,
        channel: r.channel,
        recipientId: r.recipientId,
        attempts: r.attempts,
        code: r.lastCode,
        requeueCount: r.requeueCount,
        refs: r.refs,
        updatedAt: r.updatedAt,
      })),
    };
  }

  /**
   * Idempotent. Moves a dead row, or one suppressed for a fixable reason, back
   * to pending with a fresh attempt budget. A user's opt-out is never overridden.
   */
  async requeue(
    actor: { userId: string; role?: string },
    id: string,
    now: Date = new Date(),
  ) {
    this.assertAdmin(actor);
    const row = isValidObjectId(id)
      ? await this.outbox.findById(id).lean<Row>().exec()
      : null;
    if (!row)
      throw new ResourceNotFoundException(
        'Notification not found',
        ErrorCode.MENTOR_NOTIF_NOT_FOUND,
      );
    if (row.status === OutboxStatus.PENDING)
      return { id, requeued: false, status: row.status };

    const eligible =
      row.status === OutboxStatus.DEAD ||
      (row.status === OutboxStatus.SUPPRESSED &&
        REQUEUEABLE_SUPPRESSIONS.has(row.lastCode ?? ''));
    if (!eligible) {
      throw new ResourceConflictException(
        'Only dead-lettered or fixably suppressed notifications can be requeued',
        ErrorCode.MENTOR_NOTIF_NOT_REQUEUEABLE,
        { status: row.status },
      );
    }
    const updated = await this.outbox
      .findOneAndUpdate(
        { _id: row._id, status: row.status },
        {
          $set: {
            status: OutboxStatus.PENDING,
            attempts: 0,
            nextAttemptAt: now,
            lockedUntil: null,
            lockOwner: null,
            sendStartedAt: null,
            lastCode: null,
          },
          $inc: { requeueCount: 1 },
        },
        { new: true },
      )
      .lean<Row>()
      .exec();
    if (!updated) {
      const current = await this.outbox.findById(row._id).lean<Row>().exec();
      if (current?.status === OutboxStatus.PENDING)
        return { id, requeued: false, status: current.status };
      throw new ResourceConflictException(
        'The notification changed state, check it and try again',
        ErrorCode.MENTOR_NOTIF_NOT_REQUEUEABLE,
        { status: current?.status ?? 'unknown' },
      );
    }
    this.telemetry.event('mentorship.notification.requeued', {
      id,
      actorId: actor.userId,
      kind: row.kind,
      channel: row.channel,
    });
    return { id, requeued: true, status: updated.status };
  }

  private assertAdmin(actor: { userId: string; role?: string }): void {
    if (!actor.userId || actor.role !== Role.ADMIN) {
      this.telemetry.count('mentorship_notification_admin_denied_total');
      throw new ForbiddenDomainException(
        'Only administrators can manage the notification outbox',
        ErrorCode.MENTOR_ACCESS_DENIED,
      );
    }
  }
}
