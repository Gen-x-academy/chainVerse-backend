/**
 * Canonical list of privileged actions that must leave an audit trail.
 *
 * Values are namespaced `<domain>.<verb>` so log consumers can filter by
 * domain prefix without maintaining a second mapping.
 */
export enum AuditAction {
  // Course review / moderation (src/admin-course)
  COURSE_REVIEWED = 'course.reviewed',
  COURSE_PUBLISHED = 'course.published',
  COURSE_UNPUBLISHED = 'course.unpublished',
  COURSE_UPDATED = 'course.updated',
  COURSE_DELETED = 'course.deleted',

  // Financial aid decisions (src/admin-financial-aid-management)
  FINANCIAL_AID_CREATED = 'financial_aid.created',
  FINANCIAL_AID_UPDATED = 'financial_aid.updated',
  FINANCIAL_AID_DELETED = 'financial_aid.deleted',

  // Account administration (src/admin-auth)
  ADMIN_ACCOUNT_CREATED = 'admin_account.created',
  ADMIN_ACCOUNT_UPDATED = 'admin_account.updated',
  ADMIN_ACCOUNT_DELETED = 'admin_account.deleted',

  // Abuse report moderation (src/report-abuse)
  ABUSE_REPORT_UPDATED = 'abuse_report.updated',
  ABUSE_REPORT_DELETED = 'abuse_report.deleted',

  // Organization administration (src/organization, src/organization-member)
  ORGANIZATION_CREATED = 'organization.created',
  ORGANIZATION_UPDATED = 'organization.updated',
  ORGANIZATION_DELETED = 'organization.deleted',
  ORGANIZATION_MEMBER_ADDED = 'organization_member.added',
  ORGANIZATION_MEMBER_ROLE_CHANGED = 'organization_member.role_changed',
  ORGANIZATION_MEMBER_REMOVED = 'organization_member.removed',
  ORGANIZATION_INVITATION_CREATED = 'organization_invitation.created',
  ORGANIZATION_INVITATION_ACCEPTED = 'organization_invitation.accepted',
  ORGANIZATION_INVITATION_REVOKED = 'organization_invitation.revoked',

  // Career identity (src/career)
  CAREER_PROFILE_CREATED = 'career_profile.created',
  CAREER_PROFILE_UPDATED = 'career_profile.updated',
  CAREER_PROFILE_STATUS_CHANGED = 'career_profile.status_changed',
  CAREER_REFERENCE_REQUESTED = 'career_reference.requested',
  CAREER_REFERENCE_CANCELLED = 'career_reference.cancelled',
  CAREER_REFERENCE_RESPONDED = 'career_reference.responded',
  CAREER_REFERENCE_EXPIRED = 'career_reference.expired',
  CAREER_DISPUTE_CHANGED = 'career_dispute.changed',
  CAREER_DISPUTE_READ = 'career_dispute.read',
  EMPLOYER_REFERRAL_PROGRAM_CHANGED = 'employer_referral_program.changed',
  EMPLOYER_REFERRAL_STATUS_CHANGED = 'employer_referral.status_changed',
  EMPLOYER_REFERRAL_DISCLOSURE_CHANGED = 'employer_referral.disclosure_changed',
  CAREER_ATTESTATION_PREPARED = 'career_attestation.prepared',
  CAREER_ATTESTATION_STATUS_CHANGED = 'career_attestation.status_changed',
  CAREER_ATTESTATION_SHARED = 'career_attestation.shared',
  CAREER_ATTESTATION_UNSHARED = 'career_attestation.unshared',
  CAREER_ATTESTATION_READ = 'career_attestation.read',
  CAREER_SKILL_CREATED = 'career_skill.created',
  CAREER_SKILL_UPDATED = 'career_skill.updated',
  CAREER_SKILL_DEPRECATED = 'career_skill.deprecated',
  // Career employer (src/career-employer)
  CAREER_EMPLOYER_PROFILE_CREATED = 'career_employer_profile.created',
  CAREER_EMPLOYER_PROFILE_UPDATED = 'career_employer_profile.updated',
  CAREER_EMPLOYER_PROFILE_STATUS_CHANGED = 'career_employer_profile.status_changed',
  CAREER_EMPLOYER_POLICY_UPSERTED = 'career_employer_policy.upserted',
  CAREER_EMPLOYER_BADGE_UPDATED = 'career_employer_badge.updated',
  CAREER_EMPLOYER_SUSPENSION_APPLIED = 'career_employer_suspension.applied',
  CAREER_EMPLOYER_SUSPENSION_LIFTED = 'career_employer_suspension.lifted',
  // Career verification/visibility/readiness (src/career-verification)
  CAREER_EMPLOYER_VERIFICATION_SUBMITTED = 'career_employer_verification.submitted',
  CAREER_EMPLOYER_VERIFICATION_REVIEWED = 'career_employer_verification.reviewed',
  CAREER_CANDIDATE_VERIFICATION_SUBMITTED = 'career_candidate_verification.submitted',
  CAREER_CANDIDATE_VERIFICATION_REVIEWED = 'career_candidate_verification.reviewed',
  CAREER_VISIBILITY_UPDATED = 'career_visibility.updated',
  CAREER_READINESS_COMPUTED = 'career_readiness.computed',
  // Career workspace (src/career-workspace)
  CAREER_ROLE_SWITCHED = 'career_role_context.switched',
  CAREER_PROFILE_EXPORTED = 'career_profile_export.created',
  CAREER_WORKSPACE_ONBOARDING_UPDATED = 'career_workspace_onboarding.updated',
  CAREER_EMPLOYER_TEAM_INVITED = 'career_employer_team.invited',
  CAREER_EMPLOYER_TEAM_ACCEPTED = 'career_employer_team.accepted',
  CAREER_EMPLOYER_TEAM_REVOKED = 'career_employer_team.revoked',

  // Career referral rewards (src/career-referral — CAREER-135)
  CAREER_REFERRAL_PROGRAMME_UPSERTED = 'career_referral_programme.upserted',
  CAREER_REFERRAL_REWARD_RESERVED = 'career_referral_reward.reserved',
  CAREER_REFERRAL_PLACEMENT_CONFIRMED = 'career_referral_reward.placement_confirmed',
  CAREER_REFERRAL_CONDITIONS_MET = 'career_referral_reward.conditions_met',
  CAREER_REFERRAL_REWARD_SETTLED = 'career_referral_reward.settled',
  CAREER_REFERRAL_REWARD_REFUNDED = 'career_referral_reward.refunded',
  CAREER_REFERRAL_REWARD_EXPIRED = 'career_referral_reward.expired',
  CAREER_REFERRAL_DISPUTE_OPENED = 'career_referral_dispute.opened',
  CAREER_REFERRAL_DISPUTE_RESOLVED = 'career_referral_dispute.resolved',

  // Mentorship delivery and scoped staffing (src/mentorship)
  MENTORSHIP_PROGRAM_CREATED = 'mentorship_program.created',
  MENTORSHIP_PROGRAM_UPDATED = 'mentorship_program.updated',
  MENTORSHIP_FACILITATOR_ASSIGNED = 'mentorship_facilitator.assigned',
  MENTORSHIP_FACILITATOR_REVOKED = 'mentorship_facilitator.revoked',

  // Scholarship disbursements (src/scholarship-disbursement)
  SCHOLARSHIP_ASSET_PROPOSED = 'scholarship_asset.proposed',
  SCHOLARSHIP_ASSET_APPROVED = 'scholarship_asset.approved',
  SCHOLARSHIP_ASSET_DISABLED = 'scholarship_asset.disabled',
  PAYOUT_WALLET_VERIFIED = 'payout_wallet.verified',
  PAYOUT_WALLET_CHANGED = 'payout_wallet.changed',
  SCHOLARSHIP_PAYMENT_SCHEDULED = 'scholarship_payment.scheduled',
  SCHOLARSHIP_PAYMENT_CANCELLED = 'scholarship_payment.cancelled',
  SCHOLARSHIP_PAYMENT_HOLD_RELEASED = 'scholarship_payment.hold_released',
  SCHOLARSHIP_PAYMENT_RETRIED = 'scholarship_payment.retried',
  SCHOLARSHIP_PAYMENT_FINALIZED = 'scholarship_payment.finalized',
  SCHOLARSHIP_PAYMENT_REVERSED = 'scholarship_payment.reversed',
  SCHOLARSHIP_DISBURSEMENT_RUN = 'scholarship_disbursement.run',
  // Scholarships: awards, milestones, verification, disbursements (src/scholarship)
  SCHOLARSHIP_AWARD_CREATED = 'scholarship_award.created',
  SCHOLARSHIP_SCHEDULE_CREATED = 'scholarship_schedule.created',
  SCHOLARSHIP_SCHEDULE_UPDATED = 'scholarship_schedule.updated',
  SCHOLARSHIP_SCHEDULE_ACTIVATED = 'scholarship_schedule.activated',
  SCHOLARSHIP_SCHEDULE_AMENDMENT_PROPOSED = 'scholarship_schedule.amendment_proposed',
  SCHOLARSHIP_SCHEDULE_AMENDMENT_APPROVED = 'scholarship_schedule.amendment_approved',
  SCHOLARSHIP_SCHEDULE_AMENDMENT_REJECTED = 'scholarship_schedule.amendment_rejected',
  SCHOLARSHIP_EVIDENCE_SUBMITTED = 'scholarship_evidence.submitted',
  SCHOLARSHIP_EVIDENCE_ACCESSED = 'scholarship_evidence.accessed',
  SCHOLARSHIP_VERIFIER_ASSIGNED = 'scholarship_verifier.assigned',
  SCHOLARSHIP_VERIFIER_REVOKED = 'scholarship_verifier.revoked',
  SCHOLARSHIP_VERIFICATION_DECIDED = 'scholarship_verification.decided',
  SCHOLARSHIP_PAYMENT_ELIGIBLE = 'scholarship_payment.eligible',
  SCHOLARSHIP_DISBURSEMENT_INTENT_CREATED = 'scholarship_disbursement_intent.created',
  SCHOLARSHIP_DISBURSEMENT_INTENT_TRANSITIONED = 'scholarship_disbursement_intent.transitioned',

  // Mentorship applications (src/mentorship)
  MENTORSHIP_APPLICATION_DECIDED = 'mentorship_application.decided',
  MENTORSHIP_APPLICATION_WITHDRAWN = 'mentorship_application.withdrawn',
  MENTORSHIP_APPLICATION_REAPPLIED = 'mentorship_application.reapplied',

  // Upload lifecycle (src/worker)
  FILE_UPLOAD_QUARANTINED = 'file_upload.quarantined',
  FILE_UPLOAD_SCANNED = 'file_upload.scanned',
  FILE_UPLOAD_RELEASED = 'file_upload.released',
  FILE_UPLOAD_REJECTED = 'file_upload.rejected',
  FILE_UPLOAD_DELETED = 'file_upload.deleted',

  // Mentor matching (src/mentorship)
  MENTORSHIP_PROPOSAL_CREATED = 'mentorship_proposal.created',
  MENTORSHIP_PROPOSAL_APPROVED = 'mentorship_proposal.approved',
  MENTORSHIP_PROPOSAL_REJECTED = 'mentorship_proposal.rejected',
  MENTORSHIP_PROPOSAL_WITHDRAWN = 'mentorship_proposal.withdrawn',
  MENTORSHIP_PROPOSAL_EXPIRED = 'mentorship_proposal.expired',
  MENTORSHIP_PROPOSAL_ADJUSTED = 'mentorship_proposal.adjusted',
  MENTORSHIP_PROPOSAL_SUPERSEDED = 'mentorship_proposal.superseded',
  MENTORSHIP_OVERRIDE_APPLIED = 'mentorship_override.applied',
  MENTORSHIP_ENGAGEMENT_ACTIVATED = 'mentorship_engagement.activated',
  MENTORSHIP_PROFILE_ELIGIBILITY_CHANGED = 'mentorship_profile.eligibility_changed',
  // Library configuration (src/library)
  LIBRARY_CONFIG_UPDATED = 'library_config.updated',

  // Library patron notes (src/library)
  PATRON_NOTE_CREATED = 'patron_note.created',
  PATRON_NOTE_UPDATED = 'patron_note.updated',
  PATRON_NOTE_DELETED = 'patron_note.deleted',

  // Book review / content reports (src/library)
  BOOK_REVIEW_CREATED = 'book_review.created',
  BOOK_REVIEW_DELETED = 'book_review.deleted',
  CONTENT_REPORT_CREATED = 'content_report.created',
  CONTENT_REPORT_RESOLVED = 'content_report.resolved',

  // Project milestones (CAPSTONE-060)
  PROJECT_MILESTONE_CREATED = 'project_milestone.created',
  PROJECT_MILESTONE_UPDATED = 'project_milestone.updated',
  PROJECT_MILESTONE_TRANSITIONED = 'project_milestone.transitioned',
  PROJECT_MILESTONE_REVIEWER_ASSIGNED = 'project_milestone.reviewer_assigned',

  // Project workspace (CAPSTONE-065/066/067/068)
  PROJECT_WORKSPACE_CREATED = 'project_workspace.created',
  PROJECT_WORKSPACE_UPDATED = 'project_workspace.updated',
  PROJECT_WORKSPACE_STATUS_CHANGED = 'project_workspace.status_changed',
  PROJECT_WORKSPACE_MEMBER_ADDED = 'project_workspace.member_added',
  PROJECT_WORKSPACE_CLOSURE_PROPOSED = 'project_workspace.closure_proposed',
  PROJECT_WORKSPACE_CLOSURE_CONSENTED = 'project_workspace.closure_consented',
  PROJECT_WORKSPACE_CLOSED = 'project_workspace.closed',
  PROJECT_NOTE_CREATED = 'project_note.created',
  PROJECT_NOTE_UPDATED = 'project_note.updated',
  PROJECT_NOTE_ARCHIVED = 'project_note.archived',
  PRIVATE_NOTE_CREATED = 'private_note.created',
  PRIVATE_NOTE_UPDATED = 'private_note.updated',
  PRIVATE_NOTE_ARCHIVED = 'private_note.archived',
  PROJECT_RESOURCE_SUBMITTED = 'project_resource.submitted',
  PROJECT_RESOURCE_APPROVED = 'project_resource.approved',
  PROJECT_RESOURCE_REJECTED = 'project_resource.rejected',
  PROJECT_RESOURCE_ARCHIVED = 'project_resource.archived',
}

/**
 * Result of the audited attempt. `DENIED` records authorization failures,
 * which are as interesting to a reviewer as successful mutations.
 */
export enum AuditOutcome {
  SUCCESS = 'success',
  FAILURE = 'failure',
  DENIED = 'denied',
}
