import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { EngagementStatus, ProposalStatus } from '../mentorship.constants';
import {
  MatchProposal,
  MatchProposalDocument,
} from '../schemas/match-proposal.schema';
import {
  MentorshipEngagement,
  MentorshipEngagementDocument,
} from '../schemas/mentorship-engagement.schema';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import {
  DAY_MS,
  loadMessagingSettings,
  MessagingSettings,
  ThreadCloseReason,
} from './messaging.constants';
import { MessagingErrors } from './messaging.errors';
import {
  MessagingThread,
  MessagingThreadDocument,
} from './schemas/messaging-thread.schema';

export type ThreadRecord = MessagingThread & { _id: Types.ObjectId };
export type ProposalRecord = Pick<
  MatchProposal,
  'mentorId' | 'menteeId' | 'programId' | 'status' | 'closedAt' | 'engagementId'
> & { _id: Types.ObjectId; updatedAt?: Date };
export type EngagementRecord = Pick<
  MentorshipEngagement,
  'status' | 'proposalId'
> & {
  _id: Types.ObjectId;
  updatedAt?: Date;
};

/** Whether a conversation may take new messages, derived from the proposal and engagement. */
export interface ScopeState {
  active: boolean;
  closeReason: ThreadCloseReason | null;
  /** When the scope closed. Anchors the read-only window and retention. Null while active. */
  closedAt: Date | null;
}

/**
 * Pure rule: messaging is live while a proposal is open (pending or
 * activating) or while the engagement it produced is active. Anything else,
 * including an accepted proposal with no engagement, is closed (fail closed).
 */
export function evaluateScope(
  proposal: Pick<ProposalRecord, 'status' | 'closedAt' | 'updatedAt'>,
  engagement: Pick<EngagementRecord, 'status' | 'updatedAt'> | null,
  now: Date,
): ScopeState {
  const open: ScopeState = { active: true, closeReason: null, closedAt: null };

  if (
    proposal.status === ProposalStatus.PENDING ||
    proposal.status === ProposalStatus.ACTIVATING
  ) {
    return open;
  }
  if (proposal.status === ProposalStatus.ACCEPTED) {
    if (engagement?.status === EngagementStatus.ACTIVE) return open;
    if (engagement) {
      return {
        active: false,
        closeReason: ThreadCloseReason.ENGAGEMENT_ENDED,
        closedAt: engagement.updatedAt ?? now,
      };
    }
    return {
      active: false,
      closeReason: ThreadCloseReason.SCOPE_MISSING,
      closedAt: proposal.updatedAt ?? now,
    };
  }
  return {
    active: false,
    closeReason: ThreadCloseReason.PROPOSAL_CLOSED,
    closedAt: proposal.closedAt ?? proposal.updatedAt ?? now,
  };
}

export interface ThreadContext {
  thread: ThreadRecord;
  proposal: ProposalRecord;
  engagement: EngagementRecord | null;
  scope: ScopeState;
  counterpartId: string;
  /** Until when a closed thread stays readable. Null while the thread is active. */
  readableUntil: Date | null;
}

/**
 * Resource-level authorization for messaging. Deny by default: the only way
 * in is being the mentor or mentee on the thread's proposal. Admins,
 * moderators and coordinators get no read access here; moderators see only
 * flagged messages, through the moderation endpoints.
 *
 * Every refusal for "no such thread", "not your thread" and "data
 * inconsistent" returns the same 404 so existence cannot be probed. The
 * distinction is kept in a low-cardinality counter label only.
 */
@Injectable()
export class MessagingAccessPolicy {
  readonly settings: MessagingSettings;

  constructor(
    @InjectModel(MessagingThread.name)
    private readonly threads: Model<MessagingThreadDocument>,
    @InjectModel(MatchProposal.name)
    private readonly proposals: Model<MatchProposalDocument>,
    @InjectModel(MentorshipEngagement.name)
    private readonly engagements: Model<MentorshipEngagementDocument>,
    private readonly telemetry: MentorshipTelemetry,
    config: ConfigService,
  ) {
    this.settings = loadMessagingSettings(config);
  }

  isParticipant(
    userId: string,
    proposal: Pick<ProposalRecord, 'mentorId' | 'menteeId'>,
  ): boolean {
    return (
      Boolean(userId) &&
      (proposal.mentorId === userId || proposal.menteeId === userId)
    );
  }

  counterpart(
    userId: string,
    proposal: Pick<ProposalRecord, 'mentorId' | 'menteeId'>,
  ): string {
    return proposal.mentorId === userId ? proposal.menteeId : proposal.mentorId;
  }

  readableUntil(scope: ScopeState): Date | null {
    if (scope.active || !scope.closedAt) return null;
    return new Date(
      scope.closedAt.getTime() + this.settings.readOnlyDays * DAY_MS,
    );
  }

  async loadScope(
    proposalId: string,
    now: Date,
  ): Promise<{
    proposal: ProposalRecord;
    engagement: EngagementRecord | null;
    scope: ScopeState;
  } | null> {
    if (!isValidObjectId(proposalId)) return null;
    const proposal = await this.proposals
      .findById(proposalId)
      .lean<ProposalRecord>()
      .exec();
    if (!proposal) return null;
    const engagement = await this.engagements
      .findOne({ proposalId: String(proposal._id) })
      .lean<EngagementRecord>()
      .exec();
    return {
      proposal,
      engagement,
      scope: evaluateScope(proposal, engagement, now),
    };
  }

  /** Loads a thread for a caller who must be one of its two participants. */
  async resolveForParticipant(
    userId: string,
    threadId: string,
    now = new Date(),
  ): Promise<ThreadContext> {
    if (typeof userId !== 'string' || userId.length === 0)
      this.deny('no_identity');
    if (!isValidObjectId(threadId)) this.deny('bad_id');

    const thread = await this.threads
      .findById(threadId)
      .lean<ThreadRecord>()
      .exec();
    if (!thread) this.deny('not_found');

    const loaded = await this.loadScope(thread.proposalId, now);
    if (!loaded) this.deny('scope_missing');

    const { proposal, engagement, scope } = loaded;
    if (!this.isParticipant(userId, proposal)) this.deny('not_member');
    if (
      thread.mentorId !== proposal.mentorId ||
      thread.menteeId !== proposal.menteeId
    ) {
      this.deny('participant_mismatch');
    }

    return {
      thread: thread,
      proposal,
      engagement,
      scope,
      counterpartId: this.counterpart(userId, proposal),
      readableUntil: this.readableUntil(scope),
    };
  }

  deny(reason: string): never {
    this.telemetry.count('mentorship_messaging_denied_total', { reason });
    throw MessagingErrors.threadNotFound();
  }
}
