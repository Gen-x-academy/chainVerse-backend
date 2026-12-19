import type {
  MentorshipEngagementActivatedPayload,
  MentorshipProposalClosedPayload,
  MentorshipProposalEventPayload,
} from '../../events/payloads/mentorship.payload';
import type { TemplateParams } from './templates';

/** What to tell whom, derived from a domain event. Ids and closed-set values only. */
export interface NoticeIntent {
  kind: string;
  /** Identifies the event. Together with recipient and channel it forms the dedupe key. */
  eventKey: string;
  recipients: string[];
  params: TemplateParams;
  refs: Record<string, string>;
}

const NOT_A_USER = new Set(['system', 'coordinator', '']);

function people(
  ids: Array<string | null | undefined>,
  exclude?: string | null,
): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    if (typeof id === 'string' && !NOT_A_USER.has(id) && id !== exclude)
      out.add(id);
  }
  return [...out];
}

export function proposalCreated(
  p: MentorshipProposalEventPayload,
): NoticeIntent {
  // The initiator already knows. Coordinator and system proposals notify both.
  const recipients =
    p.initiatorKind === 'mentor'
      ? people([p.menteeId])
      : p.initiatorKind === 'mentee'
        ? people([p.mentorId])
        : people([p.mentorId, p.menteeId]);
  return {
    kind: 'proposal.created',
    eventKey: `proposal.created:${p.proposalId}:v${p.termsVersion}`,
    recipients,
    params: {},
    refs: { proposalId: p.proposalId, programId: p.programId },
  };
}

export function proposalAdjusted(
  p: MentorshipProposalEventPayload,
): NoticeIntent {
  return {
    kind: 'proposal.adjusted',
    eventKey: `proposal.adjusted:${p.proposalId}:v${p.termsVersion}`,
    recipients: people([p.mentorId, p.menteeId]),
    params: {},
    refs: { proposalId: p.proposalId, programId: p.programId },
  };
}

export function proposalClosed(
  p: MentorshipProposalClosedPayload,
): NoticeIntent {
  return {
    kind: 'proposal.closed',
    eventKey: `proposal.closed:${p.proposalId}:${p.status}`,
    // The person who closed it does not need to be told.
    recipients: people([p.mentorId, p.menteeId], p.closedBy),
    params: { status: p.status },
    refs: { proposalId: p.proposalId, programId: p.programId },
  };
}

export function engagementActivated(
  p: MentorshipEngagementActivatedPayload,
): NoticeIntent {
  return {
    kind: 'engagement.activated',
    eventKey: `engagement.activated:${p.engagementId}`,
    recipients: people([p.mentorId, p.menteeId]),
    params: {},
    refs: {
      engagementId: p.engagementId,
      proposalId: p.proposalId,
      programId: p.programId,
    },
  };
}
