import client from 'prom-client';

// Create a Registry to register the metrics
export const register = new client.Registry();

// Add default metrics (CPU, memory, etc.)
client.collectDefaultMetrics({
  register,
  prefix: 'alian_structure_',
});

// Custom metrics
export const httpRequestDuration = new client.Histogram({
  name: 'alian_structure_http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.1, 0.3, 0.5, 0.7, 1, 3, 5, 7, 10],
  registers: [register],
});

export const httpRequestTotal = new client.Counter({
  name: 'alian_structure_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

export const httpRequestsInProgress = new client.Gauge({
  name: 'alian_structure_http_requests_in_progress',
  help: 'Number of HTTP requests currently in progress',
  labelNames: ['method', 'route'],
  registers: [register],
});

export const databaseQueryDuration = new client.Histogram({
  name: 'alian_structure_database_query_duration_seconds',
  help: 'Duration of database queries in seconds',
  labelNames: ['operation', 'table'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
  registers: [register],
});

export const activeConnections = new client.Gauge({
  name: 'alian_structure_active_connections',
  help: 'Number of active connections',
  labelNames: ['type'],
  registers: [register],
});

export const errorTotal = new client.Counter({
  name: 'alian_structure_errors_total',
  help: 'Total number of errors',
  labelNames: ['type', 'severity'],
  registers: [register],
});

// Business metrics examples
export const userSignups = new client.Counter({
  name: 'alian_structure_user_signups_total',
  help: 'Total number of user signups',
  registers: [register],
});

export const activeUsers = new client.Gauge({
  name: 'alian_structure_active_users',
  help: 'Number of currently active users',
  registers: [register],
});

// Compute job queue metrics
export const jobDuration = new client.Histogram({
  name: 'alian_structure_job_duration_seconds',
  help: 'Duration of compute job processing in seconds',
  labelNames: ['job_type', 'status'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300],
  registers: [register],
});

export const jobSuccessTotal = new client.Counter({
  name: 'alian_structure_job_success_total',
  help: 'Total number of successfully completed jobs',
  labelNames: ['job_type'],
  registers: [register],
});

export const jobFailureTotal = new client.Counter({
  name: 'alian_structure_job_failure_total',
  help: 'Total number of failed jobs',
  labelNames: ['job_type', 'failure_reason'],
  registers: [register],
});

export const queueLength = new client.Gauge({
  name: 'alian_structure_queue_length',
  help: 'Number of jobs in various queue states',
  labelNames: ['queue_name', 'state'],
  registers: [register],
});

// Project charter metrics (CAPSTONE-049)
export const charterCreatedTotal = new client.Counter({
  name: 'alian_structure_charter_created_total',
  help: 'Total number of project charters created',
  labelNames: ['status'],
  registers: [register],
});

export const charterTransitionTotal = new client.Counter({
  name: 'alian_structure_charter_transition_total',
  help: 'Total number of project charter lifecycle transitions',
  labelNames: ['from_status', 'to_status', 'outcome'],
  registers: [register],
});

export const charterValidationFailureTotal = new client.Counter({
  name: 'alian_structure_charter_validation_failure_total',
  help: 'Total number of project charter validation failures',
  labelNames: ['field', 'reason'],
  registers: [register],
});

export const charterIdempotencyReplayTotal = new client.Counter({
  name: 'alian_structure_charter_idempotency_replay_total',
  help: 'Total number of project charter idempotent replay responses',
  labelNames: ['operation'],
  registers: [register],
});

export const charterConcurrencyConflictTotal = new client.Counter({
  name: 'alian_structure_charter_concurrency_conflict_total',
  help: 'Total number of project charter concurrency conflicts',
  labelNames: ['operation'],
  registers: [register],
});

export const charterOperationDuration = new client.Histogram({
  name: 'alian_structure_charter_operation_duration_seconds',
  help: 'Duration of project charter operations in seconds',
  labelNames: ['operation', 'status'],
// Team rematching workflow metrics (CAPSTONE-048)
export const rematchTransitionTotal = new client.Counter({
  name: 'alian_structure_rematch_transition_total',
  help: 'Total number of team rematch workflow state transitions',
  labelNames: ['from_state', 'to_state', 'outcome'],
  registers: [register],
});

export const rematchInvalidTransitionTotal = new client.Counter({
  name: 'alian_structure_rematch_invalid_transition_total',
  help: 'Total number of rejected team rematch workflow transitions',
  labelNames: ['from_state', 'requested_state', 'reason'],
  registers: [register],
});

export const rematchSweeperRunsTotal = new client.Counter({
  name: 'alian_structure_rematch_sweeper_runs_total',
  help: 'Total number of team rematch sweeper runs',
  labelNames: ['outcome'],
  registers: [register],
});

export const rematchSweeperDuration = new client.Histogram({
  name: 'alian_structure_rematch_sweeper_duration_seconds',
  help: 'Duration of team rematch sweeper runs in seconds',
  labelNames: ['outcome'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5, 10, 30],
  registers: [register],
});

export const rematchIdempotencyTotal = new client.Counter({
  name: 'alian_structure_rematch_idempotency_total',
  help: 'Total number of team rematch idempotency outcomes',
  labelNames: ['operation', 'outcome'],
  registers: [register],
});

// Capstone proposal metrics (CAPSTONE-038/039/040/046)
// Labels intentionally exclude any private proposal, research, identity, or financial content.
export const proposalSubmissionTotal = new client.Counter({
  name: 'alian_structure_proposal_submissions_total',
  help: 'Total number of capstone proposal submission attempts',
  labelNames: ['outcome'],
  registers: [register],
});

// Capstone proposal question configuration metrics (CAPSTONE-035)
// Labels are intentionally low-cardinality and never include question text or answers.
export const proposalQuestionConfigTotal = new client.Counter({
  name: 'alian_structure_proposal_question_config_total',
  help: 'Total number of proposal question configuration operations',
  labelNames: ['operation', 'question_type', 'outcome'],
  registers: [register],
});

export const proposalQuestionValidationTotal = new client.Counter({
  name: 'alian_structure_proposal_question_validation_total',
  help: 'Total number of proposal answer validation outcomes',
  labelNames: ['question_type', 'outcome'],
  registers: [register],
});

// Capstone proposal evidence attachment metrics (CAPSTONE-036)
export const proposalEvidenceScanTotal = new client.Counter({
  name: 'alian_structure_proposal_evidence_scan_total',
  help: 'Total number of proposal evidence malware scan outcomes',
  labelNames: ['scan_state', 'outcome'],
  registers: [register],
});

export const proposalEvidenceScanDuration = new client.Histogram({
  name: 'alian_structure_proposal_evidence_scan_duration_seconds',
  help: 'Duration of proposal evidence malware scanning in seconds',
  labelNames: ['scan_state'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60],
  registers: [register],
});

export const proposalEvidenceRetentionTotal = new client.Counter({
  name: 'alian_structure_proposal_evidence_retention_total',
  help: 'Total number of proposal evidence retention/deletion processing outcomes',
  labelNames: ['action', 'outcome'],
  registers: [register],
});

// Capstone proposal eligibility preflight metrics (CAPSTONE-037)
export const proposalEligibilityPreflightTotal = new client.Counter({
  name: 'alian_structure_proposal_eligibility_preflight_total',
  help: 'Total number of proposal eligibility preflight evaluations',
  labelNames: ['result', 'outcome'],
  registers: [register],
});

export const proposalEligibilityPreflightDuration = new client.Histogram({
  name: 'alian_structure_proposal_eligibility_preflight_duration_seconds',
  help: 'Duration of proposal eligibility preflight evaluations in seconds',
  labelNames: ['result'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
  registers: [register],
});

// Capstone team conflict of interest metrics (CAPSTONE-045)
export const teamConflictDetectionTotal = new client.Counter({
  name: 'alian_structure_team_conflict_detection_total',
  help: 'Total number of team conflict of interest detection outcomes',
  labelNames: ['conflict_type', 'outcome'],
  registers: [register],
});

export const teamConflictBlockedTotal = new client.Counter({
  name: 'alian_structure_team_conflict_blocked_total',
  help: 'Total number of team actions blocked due to conflicts of interest',
  labelNames: ['conflict_type', 'action'],
  registers: [register],
});

export const teamConflictDetectionDuration = new client.Histogram({
  name: 'alian_structure_team_conflict_detection_duration_seconds',
  help: 'Duration of team conflict of interest detection in seconds',
  labelNames: ['outcome'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
// CAPSTONE-031: research theme subscription metrics (no private payload labels)
export const subscriptionMatchesTotal = new client.Counter({
  name: 'alian_structure_subscription_matches_total',
  help: 'Total number of newly matching opportunities detected for subscriptions',
  labelNames: ['outcome'],
  registers: [register],
});

export const proposalSubmissionDuration = new client.Histogram({
  name: 'alian_structure_proposal_submission_duration_seconds',
  help: 'Duration of atomic capstone proposal submission in seconds',
  labelNames: ['outcome'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [register],
});

export const proposalWithdrawalTotal = new client.Counter({
  name: 'alian_structure_proposal_withdrawals_total',
  help: 'Total number of capstone proposal withdrawal attempts',
  labelNames: ['outcome'],
  registers: [register],
});

export const subscriptionAlertsDispatchedTotal = new client.Counter({
  name: 'alian_structure_subscription_alerts_dispatched_total',
  help: 'Total number of consent-aware subscription alerts dispatched',
  labelNames: ['channel', 'outcome'],
  registers: [register],
});

export const subscriptionAlertDuration = new client.Histogram({
  name: 'alian_structure_subscription_alert_duration_seconds',
  help: 'Duration of subscription alert dispatch processing in seconds',
  labelNames: ['outcome'],
  buckets: [0.05, 0.1, 0.3, 0.5, 1, 3, 5, 10, 30],
  registers: [register],
});

// CAPSTONE-032: public discovery protection metrics
export const discoveryRequestsThrottledTotal = new client.Counter({
  name: 'alian_structure_discovery_requests_throttled_total',
  help: 'Total number of public discovery requests throttled by rate limits',
  labelNames: ['scope'],
  registers: [register],
});

export const discoveryBotBlockedTotal = new client.Counter({
  name: 'alian_structure_discovery_bot_blocked_total',
  help: 'Total number of public discovery requests blocked by bot controls',
  labelNames: ['reason'],
  registers: [register],
});

export const discoveryEnumerationSuspectedTotal = new client.Counter({
  name: 'alian_structure_discovery_enumeration_suspected_total',
  help: 'Total number of suspected enumeration attempts on public discovery',
  labelNames: ['scope'],
  registers: [register],
});

// CAPSTONE-034: proposal autosave metrics (no private payload labels)
export const proposalAutosaveTotal = new client.Counter({
  name: 'alian_structure_proposal_autosave_total',
  help: 'Total number of proposal autosave attempts',
  labelNames: ['outcome'],
  registers: [register],
});

export const proposalResubmissionTotal = new client.Counter({
  name: 'alian_structure_proposal_resubmissions_total',
  help: 'Total number of linked capstone proposal resubmission attempts',
  labelNames: ['outcome'],
  registers: [register],
});

export const proposalDuplicateActiveRejectionsTotal = new client.Counter({
  name: 'alian_structure_proposal_duplicate_active_rejections_total',
  help: 'Total number of rejected duplicate active proposal submissions',
  registers: [register],
});

export const proposalIdempotentReplaysTotal = new client.Counter({
  name: 'alian_structure_proposal_idempotent_replays_total',
  help: 'Total number of idempotent proposal request replays served',
  labelNames: ['operation'],
  registers: [register],
});

export const proposalTimelineQueriesTotal = new client.Counter({
  name: 'alian_structure_proposal_timeline_queries_total',
  help: 'Total number of proposal history/timeline queries',
  labelNames: ['outcome'],
  registers: [register],
});

export const workloadLimitRejectionsTotal = new client.Counter({
  name: 'alian_structure_workload_limit_rejections_total',
  help: 'Total number of participant workload limit rejections',
  labelNames: ['limit_type'],
  registers: [register],
});

export const proposalAutosaveConflictsTotal = new client.Counter({
  name: 'alian_structure_proposal_autosave_conflicts_total',
  help: 'Total number of proposal autosave revision conflicts detected',
  labelNames: ['resolution'],
  registers: [register],
});

export const proposalRevisionTotal = new client.Counter({
  name: 'alian_structure_proposal_revision_total',
  help: 'Total number of proposal revisions persisted',
  labelNames: ['outcome'],
  registers: [register],
});

// Team membership metrics (CAPSTONE-047)
// Labels are intentionally limited to non-sensitive dimensions (action, outcome,
// role, reason) so no private payloads or identifiers are exported.
export const teamMembershipMutationsTotal = new client.Counter({
  name: 'alian_structure_team_membership_mutations_total',
  help: 'Total number of team membership mutations by action and outcome',
  labelNames: ['action', 'outcome'],
  registers: [register],
});

export const teamMembershipActiveMembers = new client.Gauge({
  name: 'alian_structure_team_membership_active_members',
  help: 'Number of currently active team members by role',
  labelNames: ['role'],
  registers: [register],
});

export const teamMembershipReconciliationDuration = new client.Histogram({
  name: 'alian_structure_team_membership_reconciliation_duration_seconds',
  help: 'Duration of team membership reconciliation runs in seconds',
  labelNames: ['outcome'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
  registers: [register],
});

export const teamMembershipFailuresTotal = new client.Counter({
  name: 'alian_structure_team_membership_failures_total',
  help: 'Total number of team membership operation failures by action and reason',
  labelNames: ['action', 'reason'],
  registers: [register],
});
