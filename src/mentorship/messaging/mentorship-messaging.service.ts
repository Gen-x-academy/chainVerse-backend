import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import {
  ErrorCode,
  ForbiddenDomainException,
  ValidationDomainException,
} from '../../common/errors';
import { MentorshipBlockingService } from '../blocking/blocking.service';
import { isDuplicateKeyError } from '../mentorship.errors';
import {
  MatchProposal,
  MatchProposalDocument,
} from '../schemas/match-proposal.schema';
import {
  MentorshipEngagement,
  MentorshipEngagementDocument,
} from '../schemas/mentorship-engagement.schema';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import type {
  FlagMessageDto,
  ListFlagsQueryDto,
  ListMessagesQueryDto,
  ListThreadsQueryDto,
  OpenThreadDto,
  ResolveFlagDto,
  SendMessageDto,
} from './dto/messaging.dto';
import { MessageModerationRunner } from './message-moderation';
import {
  MessagingAccessPolicy,
  ThreadContext,
  ThreadRecord,
} from './messaging-access.policy';
import { MessagingAttachmentPolicy } from './messaging-attachment.policy';
import {
  DAY_MS,
  FlagResolution,
  FlagSource,
  FlagStatus,
  HOOK_REPORTER_PREFIX,
  MESSAGING_LIMITS,
  MESSAGING_MODERATOR_ROLES,
  ThreadStatus,
} from './messaging.constants';
import { MessagingErrors } from './messaging.errors';
import {
  FlagReceiptView,
  MessageView,
  ThreadView,
  toFlagReceipt,
  toMessageView,
  toThreadView,
} from './messaging.views';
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

type MessageRecord = MessagingMessage & { _id: Types.ObjectId };
type FlagRecord = MessagingFlag & { _id: Types.ObjectId };

export interface MessagingActor {
  userId: string;
  role?: string;
}

export interface MessagePage {
  items: MessageView[];
  /** Pass as `afterSeq` to fetch the next page. Equals the last returned seq, or the request's afterSeq when empty. */
  nextAfterSeq: number;
  hasMore: boolean;
}

export function normalizeBody(raw: string | undefined): string {
  return (raw ?? '').normalize('NFC').replace(/\r\n?/g, '\n').trim();
}

export function payloadHash(body: string, attachmentIds: string[]): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ body, attachmentIds: [...attachmentIds].sort() }))
    .digest('hex');
}

/**
 * MENTOR-101: messaging scoped to one proposal / engagement.
 *
 * Content handling: message bodies are written to the database and returned
 * to the two participants (and to a moderator for flagged messages). They are
 * never passed to a logger, a metric label, an error message or a `details`
 * object. Telemetry carries ids and lengths only.
 */
@Injectable()
export class MentorshipMessagingService {
  constructor(
    @InjectModel(MessagingThread.name)
    private readonly threads: Model<MessagingThreadDocument>,
    @InjectModel(MessagingMessage.name)
    private readonly messages: Model<MessagingMessageDocument>,
    @InjectModel(MessagingFlag.name)
    private readonly flags: Model<MessagingFlagDocument>,
    @InjectModel(MatchProposal.name)
    private readonly proposals: Model<MatchProposalDocument>,
    @InjectModel(MentorshipEngagement.name)
    private readonly engagements: Model<MentorshipEngagementDocument>,
    private readonly access: MessagingAccessPolicy,
    private readonly attachments: MessagingAttachmentPolicy,
    private readonly moderation: MessageModerationRunner,
    private readonly blocking: MentorshipBlockingService,
    private readonly telemetry: MentorshipTelemetry,
  ) {}

  // ── Threads ───────────────────────────────────────────────────────────────

  /** Idempotent get-or-create of the thread for a proposal or engagement. */
  async openThread(userId: string, dto: OpenThreadDto): Promise<ThreadView> {
    if (!userId) this.access.deny('no_identity');
    if (dto.proposalId && dto.engagementId) {
      throw new ValidationDomainException(
        'Send either proposalId or engagementId, not both',
      );
    }
    const now = new Date();

    let proposalId = dto.proposalId;
    if (!proposalId && dto.engagementId) {
      const eng = isValidObjectId(dto.engagementId)
        ? await this.engagements
            .findById(dto.engagementId)
            .lean<{ proposalId: string }>()
            .exec()
        : null;
      if (!eng) this.denyScope('engagement_not_found');
      proposalId = eng.proposalId;
    }

    const loaded = await this.access.loadScope(proposalId as string, now);
    if (!loaded) this.denyScope('proposal_not_found');
    const { proposal, engagement, scope } = loaded;
    if (!this.access.isParticipant(userId, proposal))
      this.denyScope('not_member');

    const existing = await this.threads
      .findOne({ proposalId: String(proposal._id) })
      .lean<ThreadRecord>()
      .exec();
    if (!existing && !scope.active) throw MessagingErrors.scopeNotActive();

    let thread = existing;
    if (!thread) {
      thread = await this.upsertThread(
        proposal,
        engagement?._id ? String(engagement._id) : null,
      );
    } else if (!thread.engagementId && engagement) {
      thread =
        (await this.threads
          .findOneAndUpdate(
            { _id: thread._id, engagementId: null },
            { $set: { engagementId: String(engagement._id) } },
            { new: true },
          )
          .lean<ThreadRecord>()
          .exec()) ?? thread;
    }

    return toThreadView(thread, {
      writable: scope.active && this.access.settings.sendEnabled,
      readableUntil: this.access.readableUntil(scope),
    });
  }

  async listThreads(
    userId: string,
    query: ListThreadsQueryDto,
  ): Promise<{ items: ThreadView[] }> {
    if (!userId) this.access.deny('no_identity');
    const filter: Record<string, unknown> = {
      $or: [{ mentorId: userId }, { menteeId: userId }],
    };
    if (query.status) filter.status = query.status;
    const rows = await this.threads
      .find(filter)
      .sort({ lastMessageAt: -1, _id: -1 })
      .limit(query.limit ?? MESSAGING_LIMITS.defaultPageSize)
      .lean<ThreadRecord[]>()
      .exec();
    return { items: rows.map((r) => toThreadView(r)) };
  }

  async getThread(userId: string, threadId: string): Promise<ThreadView> {
    const ctx = await this.access.resolveForParticipant(userId, threadId);
    await this.syncClosure(ctx);
    return toThreadView(ctx.thread, {
      writable: ctx.scope.active && this.access.settings.sendEnabled,
      readableUntil: ctx.readableUntil,
    });
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  async listMessages(
    userId: string,
    threadId: string,
    query: ListMessagesQueryDto,
  ): Promise<MessagePage> {
    const ctx = await this.access.resolveForParticipant(userId, threadId);
    await this.syncClosure(ctx);
    this.assertReadable(ctx, new Date());

    const afterSeq = query.afterSeq ?? 0;
    const limit = query.limit ?? MESSAGING_LIMITS.defaultPageSize;
    const rows = await this.messages
      .find({ threadId: String(ctx.thread._id), seq: { $gt: afterSeq } })
      .sort({ seq: 1 })
      .limit(limit + 1)
      .lean<MessageRecord[]>()
      .exec();

    const page = rows.slice(0, limit);
    return {
      items: page.map((m) => toMessageView(m, userId)),
      nextAfterSeq: page.length ? page[page.length - 1].seq : afterSeq,
      hasMore: rows.length > limit,
    };
  }

  async sendMessage(
    userId: string,
    threadId: string,
    dto: SendMessageDto,
  ): Promise<{ message: MessageView; replayed: boolean }> {
    // Membership first: nonmembers learn nothing, not even whether sending is enabled.
    const ctx = await this.access.resolveForParticipant(userId, threadId);
    if (!this.access.settings.sendEnabled) {
      this.telemetry.count('mentorship_messaging_denied_total', {
        reason: 'kill_switch',
      });
      throw MessagingErrors.disabled();
    }

    const body = normalizeBody(dto.body);
    const attachmentIds = dto.attachmentIds ?? [];
    if (body.length === 0 && attachmentIds.length === 0)
      throw MessagingErrors.empty();
    const hash = payloadHash(body, attachmentIds);
    const tid = String(ctx.thread._id);

    // A retry of an accepted message succeeds even if the thread has since closed.
    const prior = await this.messages
      .findOne({
        threadId: tid,
        senderId: userId,
        clientMessageId: dto.clientMessageId,
      })
      .lean<MessageRecord>()
      .exec();
    if (prior) return this.replay(prior, hash, userId);

    await this.syncClosure(ctx);
    if (!ctx.scope.active) {
      this.telemetry.count('mentorship_messaging_denied_total', {
        reason: 'thread_closed',
      });
      throw MessagingErrors.threadClosed(ctx.scope.closeReason);
    }

    await this.blocking.assertNotBlocked(
      userId,
      ctx.counterpartId,
      'messaging',
    );

    const refs = await this.attachments.resolve(userId, attachmentIds);

    const outcome = await this.moderation.screen({
      threadId: tid,
      senderId: userId,
      recipientId: ctx.counterpartId,
      body,
      attachmentCount: refs.length,
    });
    if (outcome.rejected) {
      this.telemetry.count('mentorship_messaging_rejected_total', {
        reason: 'policy_hook',
      });
      throw MessagingErrors.rejectedByPolicy(outcome.rejected.code);
    }

    // Allocate the next sequence number. The filter on `open` makes a concurrent close win cleanly.
    const bumped = await this.threads
      .findOneAndUpdate(
        { _id: ctx.thread._id, status: ThreadStatus.OPEN },
        { $inc: { lastSeq: 1 } },
        { new: true },
      )
      .lean<ThreadRecord>()
      .exec();
    if (!bumped) {
      this.telemetry.count('mentorship_messaging_denied_total', {
        reason: 'thread_closed',
      });
      throw MessagingErrors.threadClosed(null);
    }

    let created: MessageRecord;
    try {
      created = await this.messages.create({
        threadId: tid,
        seq: bumped.lastSeq,
        senderId: userId,
        clientMessageId: dto.clientMessageId,
        payloadHash: hash,
        body,
        attachments: refs,
        flagged: outcome.flags.length > 0,
      });
    } catch (err) {
      if (isDuplicateKeyError(err, 'clientMessageId')) {
        // Two identical retries raced: the other one won. Sequence gap is harmless.
        const winner = await this.messages
          .findOne({
            threadId: tid,
            senderId: userId,
            clientMessageId: dto.clientMessageId,
          })
          .lean<MessageRecord>()
          .exec();
        if (winner) return this.replay(winner, hash, userId);
      }
      throw err;
    }

    await this.threads
      .updateOne(
        { _id: ctx.thread._id },
        { $set: { lastMessageAt: created.createdAt ?? new Date() } },
      )
      .exec();

    for (const f of outcome.flags) {
      await this.createFlag({
        messageId: String(created._id),
        threadId: tid,
        reporterId: `${HOOK_REPORTER_PREFIX}${f.hook}`,
        source: FlagSource.HOOK,
        reasonCode: f.code,
        note: null,
      });
    }

    this.telemetry.count('mentorship_messages_sent_total', {
      outcome: 'created',
    });
    this.telemetry.event('mentorship.messaging.message_sent', {
      threadId: tid,
      messageId: String(created._id),
      seq: created.seq,
      bodyLength: body.length,
      attachmentCount: refs.length,
    });
    return { message: toMessageView(created, userId), replayed: false };
  }

  // ── Reports and moderation ────────────────────────────────────────────────

  async flagMessage(
    userId: string,
    threadId: string,
    messageId: string,
    dto: FlagMessageDto,
  ): Promise<FlagReceiptView> {
    const ctx = await this.access.resolveForParticipant(userId, threadId);
    await this.syncClosure(ctx);
    this.assertReadable(ctx, new Date());

    const message = isValidObjectId(messageId)
      ? await this.messages
          .findOne({ _id: messageId, threadId: String(ctx.thread._id) })
          .lean<MessageRecord>()
          .exec()
      : null;
    if (!message) throw MessagingErrors.messageNotFound();
    if (message.senderId === userId) throw MessagingErrors.cannotFlagOwn();

    const flag = await this.createFlag({
      messageId: String(message._id),
      threadId: String(ctx.thread._id),
      reporterId: userId,
      source: FlagSource.PARTICIPANT,
      reasonCode: dto.reasonCode,
      note: dto.note ? normalizeBody(dto.note) || null : null,
    });
    await this.messages
      .updateOne({ _id: message._id }, { $set: { flagged: true } })
      .exec();
    return toFlagReceipt(flag);
  }

  async listFlags(actor: MessagingActor, query: ListFlagsQueryDto) {
    this.assertModerator(actor);
    const rows = await this.flags
      .find({ status: query.status ?? FlagStatus.OPEN })
      .sort({ createdAt: 1 })
      .limit(query.limit ?? MESSAGING_LIMITS.defaultPageSize)
      .lean<FlagRecord[]>()
      .exec();
    const msgs = rows.length
      ? await this.messages
          .find({ _id: { $in: rows.map((r) => r.messageId) } })
          .lean<MessageRecord[]>()
          .exec()
      : [];
    const byId = new Map(msgs.map((m) => [String(m._id), m]));

    this.telemetry.event('mentorship.messaging.moderator_read', {
      actorId: actor.userId,
      flagCount: rows.length,
    });
    return {
      items: rows.map((f) => {
        const m = byId.get(f.messageId);
        return {
          id: String(f._id),
          messageId: f.messageId,
          threadId: f.threadId,
          source: f.source,
          reasonCode: f.reasonCode,
          note: f.note,
          status: f.status,
          createdAt: f.createdAt,
          message: m
            ? {
                seq: m.seq,
                senderId: m.senderId,
                body: m.body,
                hidden: m.hidden,
                attachments: (m.attachments ?? []).map((a) => ({
                  uploadId: a.uploadId,
                  name: a.name,
                  mimeType: a.mimeType,
                })),
                createdAt: m.createdAt,
              }
            : null,
          contentPurged: !m,
        };
      }),
    };
  }

  /** Idempotent: repeating the same action is a no-op, a different action on a resolved flag is a 409. */
  async resolveFlag(
    actor: MessagingActor,
    flagId: string,
    dto: ResolveFlagDto,
  ) {
    this.assertModerator(actor);
    const flag = isValidObjectId(flagId)
      ? await this.flags.findById(flagId).lean<FlagRecord>().exec()
      : null;
    if (!flag) throw MessagingErrors.flagNotFound();

    const target =
      dto.action === FlagResolution.HIDE
        ? FlagStatus.ACTIONED
        : FlagStatus.DISMISSED;
    if (flag.status !== FlagStatus.OPEN) {
      if (flag.status === target) return toFlagReceipt(flag);
      throw MessagingErrors.flagAlreadyResolved(flag.status);
    }

    // Hide first (idempotent), then close the flag, so a half-finished call leaves the flag open to retry.
    if (dto.action === FlagResolution.HIDE) {
      await this.messages
        .updateOne(
          { _id: flag.messageId },
          {
            $set: {
              hidden: true,
              hiddenAt: new Date(),
              hiddenBy: actor.userId,
            },
          },
        )
        .exec();
    }
    const updated = await this.flags
      .findOneAndUpdate(
        { _id: flag._id, status: FlagStatus.OPEN },
        {
          $set: {
            status: target,
            resolution: dto.action,
            resolutionReason: dto.reasonCode ?? null,
            reviewedBy: actor.userId,
            reviewedAt: new Date(),
          },
        },
        { new: true },
      )
      .lean<FlagRecord>()
      .exec();
    if (!updated) {
      const current = await this.flags
        .findById(flag._id)
        .lean<FlagRecord>()
        .exec();
      if (current && current.status === target) return toFlagReceipt(current);
      throw MessagingErrors.flagAlreadyResolved(current?.status ?? 'unknown');
    }
    this.telemetry.count('mentorship_message_flags_resolved_total', {
      action: dto.action,
    });
    this.telemetry.event('mentorship.messaging.flag_resolved', {
      flagId: String(flag._id),
      actorId: actor.userId,
      action: dto.action,
    });
    return toFlagReceipt(updated);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private assertModerator(actor: MessagingActor): void {
    if (
      !actor.userId ||
      !actor.role ||
      !MESSAGING_MODERATOR_ROLES.includes(actor.role)
    ) {
      this.telemetry.count('mentorship_messaging_denied_total', {
        reason: 'not_moderator',
      });
      throw new ForbiddenDomainException(
        'Only moderators can review flagged messages',
        ErrorCode.MENTOR_ACCESS_DENIED,
      );
    }
  }

  private assertReadable(ctx: ThreadContext, now: Date): void {
    if (ctx.scope.active) return;
    if (ctx.thread.purgedAt || (ctx.readableUntil && now > ctx.readableUntil)) {
      this.telemetry.count('mentorship_messaging_denied_total', {
        reason: 'thread_expired',
      });
      throw MessagingErrors.threadExpired();
    }
  }

  private replay(prior: MessageRecord, hash: string, userId: string) {
    if (prior.payloadHash !== hash) throw MessagingErrors.idempotencyConflict();
    this.telemetry.count('mentorship_messages_sent_total', {
      outcome: 'replayed',
    });
    return { message: toMessageView(prior, userId), replayed: true };
  }

  /** Stores the closure the first time any request notices it. The sweeper covers idle threads. */
  private async syncClosure(ctx: ThreadContext): Promise<void> {
    if (ctx.scope.active || ctx.thread.status === ThreadStatus.CLOSED) return;
    const closedAt = ctx.scope.closedAt ?? new Date();
    const res = await this.threads
      .updateOne(
        { _id: ctx.thread._id, status: ThreadStatus.OPEN },
        {
          $set: {
            status: ThreadStatus.CLOSED,
            closedReason: ctx.scope.closeReason,
            closedAt,
            retentionUntil: new Date(
              closedAt.getTime() + this.access.settings.retentionDays * DAY_MS,
            ),
          },
        },
      )
      .exec();
    if (res.modifiedCount > 0) {
      this.telemetry.count('mentorship_messaging_threads_closed_total', {
        reason: String(ctx.scope.closeReason),
      });
    }
  }

  private async upsertThread(
    proposal: {
      _id: Types.ObjectId;
      mentorId: string;
      menteeId: string;
      programId: string;
    },
    engagementId: string | null,
  ): Promise<ThreadRecord> {
    const proposalId = String(proposal._id);
    const run = () =>
      this.threads
        .findOneAndUpdate(
          { proposalId },
          {
            $setOnInsert: {
              proposalId,
              mentorId: proposal.mentorId,
              menteeId: proposal.menteeId,
              programId: proposal.programId,
              status: ThreadStatus.OPEN,
              lastSeq: 0,
            },
            ...(engagementId ? { $set: { engagementId } } : {}),
          },
          { new: true, upsert: true },
        )
        .lean<ThreadRecord>()
        .exec();
    try {
      return await run();
    } catch (err) {
      // Two first-time opens raced on the unique proposalId index; the loser re-reads.
      if (!isDuplicateKeyError(err)) throw err;
      return await run();
    }
  }

  private async createFlag(input: {
    messageId: string;
    threadId: string;
    reporterId: string;
    source: FlagSource;
    reasonCode: string;
    note: string | null;
  }): Promise<FlagRecord> {
    try {
      const created = (await this.flags.create(input)) as unknown as FlagRecord;
      this.telemetry.count('mentorship_message_flags_total', {
        source: input.source,
      });
      return created;
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      const existing = await this.flags
        .findOne({ messageId: input.messageId, reporterId: input.reporterId })
        .lean<FlagRecord>()
        .exec();
      if (!existing) throw err;
      return existing;
    }
  }

  private denyScope(reason: string): never {
    this.telemetry.count('mentorship_messaging_denied_total', { reason });
    throw MessagingErrors.scopeNotFound();
  }
}
