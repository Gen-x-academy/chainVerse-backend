/**
 * Typed constants for every domain event published in the system.
 * Always use these constants (never raw strings) when emitting or listening
 * so that a rename is caught at compile time.
 */
export const DomainEvents = {
  /** Fired after a student account is successfully created. */
  STUDENT_REGISTERED: 'student.registered',

  /** Fired after a student is enrolled in a course. */
  STUDENT_ENROLLED: 'student.enrolled',

  /** Fired when a student requests a verification email resend (distinct from initial registration). */
  VERIFICATION_EMAIL_RESENT: 'student.verification-email-resent',

  /** Fired after an admin/moderator approves a financial-aid application. */
  FINANCIAL_AID_APPROVED: 'financial-aid.approved',

  /** Fired after a certificate (NFT achievement) is issued to a student. */
  CERTIFICATE_ISSUED: 'certificate.issued',

  /** Fired after a mentorship application form version is published (MENTOR-032). */
  MENTORSHIP_FORM_PUBLISHED: 'mentorship.form.published',

  /** Fired after an eligibility rule-set version is published (MENTOR-033). */
  MENTORSHIP_RULESET_PUBLISHED: 'mentorship.ruleset.published',

  /** Fired after an applicant submits a mentorship application. */
  MENTORSHIP_APPLICATION_SUBMITTED: 'mentorship.application.submitted',

  /** Fired after an application is (re)assigned or unassigned in a review queue (MENTOR-034). */
  MENTORSHIP_REVIEW_ASSIGNED: 'mentorship.review.assigned',

  /** Fired after a reviewer records a decision on an application (MENTOR-034). */
  MENTORSHIP_REVIEW_DECIDED: 'mentorship.review.decided',

  /** Fired by the review sweeper when an application passes its review due date. */
  MENTORSHIP_REVIEW_OVERDUE: 'mentorship.review.overdue',
  /** Fired after a structured decision is recorded on a mentorship application. */
  MENTORSHIP_APPLICATION_DECIDED: 'mentorship.application.decided',

  /** Fired after an applicant withdraws a mentorship application. */
  MENTORSHIP_APPLICATION_WITHDRAWN: 'mentorship.application.withdrawn',

  /** Fired after an applicant reapplies to a mentorship program. */
  MENTORSHIP_APPLICATION_REAPPLIED: 'mentorship.application.reapplied',
  /** Fired when a mentor match proposal is created (participant or coordinator). */
  MENTORSHIP_PROPOSAL_CREATED: 'mentorship.proposal-created',

  /** Fired when a coordinator changes a pending proposal; participants must re-approve. */
  MENTORSHIP_PROPOSAL_ADJUSTED: 'mentorship.proposal-adjusted',

  /** Fired when a proposal is rejected, withdrawn, expired or superseded. */
  MENTORSHIP_PROPOSAL_CLOSED: 'mentorship.proposal-closed',

  /** Fired once all required approvals activate an engagement. */
  MENTORSHIP_ENGAGEMENT_ACTIVATED: 'mentorship.engagement-activated',
  /** Fired after a credential issue, revocation or supersession commits. */
  MENTORSHIP_CREDENTIAL_STATUS_CHANGED:
    'mentorship.credential.status-changed',
  /** Fired when a recipient's verified payout address changes (payments go on hold). */
  SCHOLARSHIP_PAYOUT_WALLET_CHANGED: 'scholarship.payout-wallet-changed',

  /** Fired once when a scholarship payment reaches its terminal on-chain outcome. */
  SCHOLARSHIP_PAYMENT_SETTLED: 'scholarship.payment-settled',
  /**
   * Fired at most once per award milestone, when a verifier approval makes the
   * installment payable. Consumed by the disbursement-intent listener.
   */
  SCHOLARSHIP_PAYMENT_ELIGIBLE: 'scholarship.payment-eligible',

  /** Fired when a new disbursement intent is created (never on a replay). */
  SCHOLARSHIP_DISBURSEMENT_INTENT_CREATED:
    'scholarship.disbursement-intent-created',
  /** Fired after a sponsor deposit is credited to a scholarship fund. */
  SCHOLARSHIP_DEPOSIT_CREDITED: 'scholarship-finance.deposit.credited',

  /** Fired after a refund / returned payment is completed. */
  SCHOLARSHIP_REFUND_COMPLETED: 'scholarship-finance.refund.completed',

  /**
   * Fired when a recovery claim is approved. Listeners must deliver the
   * recovery notice to the recipient — collection is never automatic.
   */
  SCHOLARSHIP_RECOVERY_OPENED: 'scholarship-finance.recovery.opened',

  /** Fired by the integrity job when ledger balances or recoveries drift. */
  SCHOLARSHIP_LEDGER_DRIFT_DETECTED:
    'scholarship-finance.ledger.drift-detected',

  /**
   * Fired once per budget reservation transition (created, confirmed, released),
   * staged in the same transaction as the ledger `$inc` (#1255). Replaces the
   * silent two-write sequence that could inflate `reservedAmount` with no
   * reservation justifying it.
   */
  SCHOLARSHIP_BUDGET_RESERVATION_CHANGED:
    'scholarship.budget-reservation-changed',

  /**
   * Fired once per award status transition that moves budget (accepted, declined,
   * rescinded, expired), staged in the same transaction as the reservation
   * transition (#1255).
   */
  SCHOLARSHIP_AWARD_STATUS_CHANGED: 'scholarship.award-status-changed',

  /** Fired after a library item is checked out and a receipt is created. */
  LIBRARY_CHECKOUT_RECEIPT_CREATED: 'library.checkout.receipt_created',

  /** Fired after a library item is returned and a receipt is created. */
  LIBRARY_RETURN_RECEIPT_CREATED: 'library.return.receipt_created',

  /** Fired after a project charter is created (CAPSTONE-049). */
  PROJECT_CHARTER_CREATED: 'project-charter.created',

  /** Fired after a project charter is updated (CAPSTONE-049). */
  PROJECT_CHARTER_UPDATED: 'project-charter.updated',

  /** Fired after a project charter lifecycle transition commits (CAPSTONE-049). */
  PROJECT_CHARTER_TRANSITIONED: 'project-charter.transitioned',

  /** Fired after a participant accepts a charter term version (CAPSTONE-049). */
  PROJECT_CHARTER_TERMS_ACCEPTED: 'project-charter.terms-accepted',

  /** Fired when charter validation fails; payloads carry codes only, never private content (CAPSTONE-049). */
  PROJECT_CHARTER_VALIDATION_FAILED: 'project-charter.validation-failed',

  /** Fired when a team rematch request is submitted (CAPSTONE-048). */
  TEAM_REMATCH_REQUESTED: 'team.rematch.requested',

  /** Fired when a coordinator records a review decision on a rematch request. */
  TEAM_REMATCH_REVIEWED: 'team.rematch.reviewed',

  /** Fired when a successor invitation is issued for an approved rematch. */
  TEAM_REMATCH_SUCCESSOR_INVITED: 'team.rematch.successor-invited',

  /** Fired when a successor accepts a rematch invitation. */
  TEAM_REMATCH_INVITATION_ACCEPTED: 'team.rematch.invitation-accepted',

  /** Fired when a successor invitation expires without acceptance. */
  TEAM_REMATCH_INVITATION_EXPIRED: 'team.rematch.invitation-expired',

  /** Fired when a continuity plan is recorded for an in-flight rematch. */
  TEAM_REMATCH_CONTINUITY_PLANNED: 'team.rematch.continuity-planned',

  /** Fired when required consent is captured for a rematch. */
  TEAM_REMATCH_CONSENT_CAPTURED: 'team.rematch.consent-captured',

  /** Fired when a rematch completes and membership is transferred. */
  TEAM_REMATCH_COMPLETED: 'team.rematch.completed',

  /** Fired when a rematch request is rejected during review. */
  TEAM_REMATCH_REJECTED: 'team.rematch.rejected',

  /** Fired when a rematch request is cancelled before completion. */
  TEAM_REMATCH_CANCELLED: 'team.rematch.cancelled',

  /**
   * Fired once when a participant records an explicit charter acceptance
   * (CAPSTONE-050). Payload carries only identifiers, charter hash, version and
   * timestamps — never private charter content.
   */
  CAPSTONE_CHARTER_ACCEPTANCE_RECORDED:
    'capstone.charter.acceptance-recorded',

  /**
   * Fired once per charter lifecycle transition (draft, published, superseded,
   * expired, revoked) so downstream listeners can react without private payloads
   * (CAPSTONE-050).
   */
  CAPSTONE_CHARTER_STATUS_CHANGED: 'capstone.charter.status-changed',

  /** Fired once when a capstone proposal submission commits atomically (CAPSTONE-038). */
  CAPSTONE_PROPOSAL_SUBMITTED: 'capstone.proposal.submitted',

  /** Fired once when a capstone proposal is withdrawn before its configured cutoff (CAPSTONE-039). */
  CAPSTONE_PROPOSAL_WITHDRAWN: 'capstone.proposal.withdrawn',

  /** Fired once when a withdrawn capstone proposal is resubmitted as a linked revision (CAPSTONE-039). */
  CAPSTONE_PROPOSAL_RESUBMITTED: 'capstone.proposal.resubmitted',

  /** Fired when a participant's proposal history or status timeline is accessed (CAPSTONE-040). */
  CAPSTONE_PROPOSAL_TIMELINE_ACCESSED: 'capstone.proposal.timeline-accessed',

  /** Fired when a participant workload limit (concurrent projects, weekly time, team size, supervision capacity) is enforced (CAPSTONE-046). */
  CAPSTONE_WORKLOAD_LIMIT_ENFORCED: 'capstone.workload.limit-enforced',

  /** Fired when a project team formation request is created (CAPSTONE-041). */
  CAPSTONE_TEAM_FORMATION_REQUEST_CREATED:
    'capstone.team-formation-request.created',

  /** Fired when a project team formation request expires (CAPSTONE-041). */
  CAPSTONE_TEAM_FORMATION_REQUEST_EXPIRED:
    'capstone.team-formation-request.expired',

  /** Fired when a participant is invited to a project team (CAPSTONE-042). */
  CAPSTONE_TEAM_INVITATION_SENT: 'capstone.team-invitation.sent',

  /** Fired when a project team invitation is accepted (CAPSTONE-042). */
  CAPSTONE_TEAM_INVITATION_ACCEPTED: 'capstone.team-invitation.accepted',

  /** Fired when a project team invitation expires (CAPSTONE-042). */
  CAPSTONE_TEAM_INVITATION_EXPIRED: 'capstone.team-invitation.expired',

  /** Fired when a project team invitation is revoked (CAPSTONE-042). */
  CAPSTONE_TEAM_INVITATION_REVOKED: 'capstone.team-invitation.revoked',

  /** Fired when a member or supervisor acceptance decision is recorded (CAPSTONE-043). */
  CAPSTONE_TEAM_ACCEPTANCE_DECISION_RECORDED:
    'capstone.team-acceptance-decision.recorded',

  /** Fired once all required approvals activate a project team (CAPSTONE-043). */
  CAPSTONE_TEAM_ACTIVATED: 'capstone.team.activated',

  /** Fired when a project role definition is created (CAPSTONE-044). */
  CAPSTONE_PROJECT_ROLE_CREATED: 'capstone.project-role.created',

  /** Fired when a project role definition is updated (CAPSTONE-044). */
  CAPSTONE_PROJECT_ROLE_UPDATED: 'capstone.project-role.updated',

  /** Fired after a proposal question version is published (CAPSTONE-035). */
  PROPOSAL_QUESTIONS_VERSION_PUBLISHED: 'proposal.questions.version-published',

  /** Fired after a proposal evidence attachment is registered (CAPSTONE-036). */
  PROPOSAL_EVIDENCE_ATTACHED: 'proposal.evidence.attached',

  /** Fired when a proposal evidence attachment's malware-scan state changes (CAPSTONE-036). */
  PROPOSAL_EVIDENCE_SCAN_STATE_CHANGED: 'proposal.evidence.scan-state-changed',

  /** Fired when a proposal evidence attachment is marked deleted or purged (CAPSTONE-036). */
  PROPOSAL_EVIDENCE_DELETION_STATE_CHANGED:
    'proposal.evidence.deletion-state-changed',

  /** Fired after a proposal eligibility preflight evaluation completes (CAPSTONE-037). */
  PROPOSAL_ELIGIBILITY_PREFLIGHT_EVALUATED:
    'proposal.eligibility.preflight-evaluated',

  /** Fired when a team conflict of interest is detected (CAPSTONE-045). */
  TEAM_CONFLICT_DETECTED: 'team.conflict.detected',

  /** Fired when team activation is blocked by an unresolved conflict (CAPSTONE-045). */
  TEAM_ACTIVATION_BLOCKED: 'team.activation.blocked',
  /** Fired after a user creates a research theme / saved-search subscription (CAPSTONE-031). */
  RESEARCH_THEME_SUBSCRIPTION_CREATED: 'research-theme.subscription.created',

  /** Fired after a research theme subscription is updated or paused (CAPSTONE-031). */
  RESEARCH_THEME_SUBSCRIPTION_UPDATED: 'research-theme.subscription.updated',

  /** Fired after a research theme subscription is removed (CAPSTONE-031). */
  RESEARCH_THEME_SUBSCRIPTION_DELETED: 'research-theme.subscription.deleted',

  /** Fired once per newly matching opportunity for a subscription, deduplicated (CAPSTONE-031). */
  RESEARCH_THEME_OPPORTUNITY_MATCHED: 'research-theme.opportunity.matched',

  /** Fired when a public discovery request is rejected by scraping/bot controls (CAPSTONE-032). */
  DISCOVERY_SCRAPING_BLOCKED: 'discovery.scraping.blocked',

  /** Fired after a member joins a team (CAPSTONE-047). */
  TEAM_MEMBER_JOINED: 'team.member.joined',

  /** Fired after a member leaves a team voluntarily (CAPSTONE-047). */
  TEAM_MEMBER_LEFT: 'team.member.left',

  /** Fired after a member is removed from a team by an authorized actor (CAPSTONE-047). */
  TEAM_MEMBER_REMOVED: 'team.member.removed',

  /** Fired after a member's team role changes (CAPSTONE-047). */
  TEAM_MEMBER_ROLE_CHANGED: 'team.member.role-changed',

  /** Fired after a member is substituted by another member (CAPSTONE-047). */
  TEAM_MEMBER_SUBSTITUTED: 'team.member.substituted',

  /** Fired once per applied membership transition, including effective-date changes (CAPSTONE-047). */
  TEAM_MEMBERSHIP_TRANSITION_APPLIED: 'team.membership.transition-applied',
} as const;

export type DomainEventName = (typeof DomainEvents)[keyof typeof DomainEvents];
