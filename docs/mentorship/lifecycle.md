# Mentorship lifecycle state machine (MENTOR-004)

Backend implementation of the shared MENTOR-004 work item in the Foundation track. Code lives in
`src/mentorship/lifecycle/`.

## States

`draft`, `published`, `accepting`, `matched`, `active`, `paused`, `completed`, `cancelled`, `disputed`, `archived`.

## Transitions

The transition table is the whole policy (`mentorship-lifecycle.machine.ts`). A pair not listed is forbidden for everyone,
and a listed pair is open only to the listed actor kinds, so access is denied by default.

| From | To | Who |
| --- | --- | --- |
| draft | published, archived, cancelled | owner, admin |
| published | draft, accepting, archived, cancelled | owner, admin |
| accepting | published, archived, cancelled | owner, admin |
| accepting | matched | system, admin |
| matched | accepting | system, admin |
| matched | active | owner, system, admin |
| matched, active, paused | cancelled | owner, mentee, admin |
| active | paused | owner, mentee, admin |
| paused | active | owner, mentee, admin |
| active | completed | owner, system, admin |
| matched, active, paused, completed | disputed | owner, mentee, admin |
| disputed | active, completed, cancelled | **admin only** |
| completed, cancelled | archived | owner, system, admin |

`archived` is final. Every state is reachable from `draft`.

**Actor kinds** are `owner` (the mentor), `mentee`, `admin` and `system` (a background workflow such as matching). The
caller of the service decides which kind an authenticated request is, from the principal and the mentorship's participants;
the service trusts the actor it is given.

## Behaviour

- **Idempotent.** Asking for the state a mentorship is already in succeeds with `changed: false` and records nothing, so a
  client can retry after a timeout.
- **Stable errors.** A move that is not an edge returns `BIZ_MENTORSHIP_TRANSITION_FORBIDDEN` (422) and names the allowed
  next states. An edge the actor may not use returns `AUTH_INSUFFICIENT_PERMISSIONS` (403). A missing or unusable reason
  returns `VAL_MENTORSHIP_REASON_REQUIRED` (400). A lost race returns `BIZ_MENTORSHIP_LIFECYCLE_CONFLICT` (409).
- **Reasons.** Required to cancel, pause or dispute, and for any move out of a dispute; optional otherwise; at most 500
  characters; stored trimmed. Authorisation is checked first, so an unauthorised caller learns nothing about reasons.
- **Audit.** Every change appends one row to `mentorship_lifecycle_events` with the prior state, the new state, the actor,
  the reason and the time. The collection is unique on `(mentorshipId, sequence)`, so a replay cannot add a second row.
- **Concurrency.** The state is updated only if both the version and the state still match what was read; otherwise
  nothing is written.

## Persistence

| Collection | Purpose |
| --- | --- |
| `mentorship_lifecycles` | Current `state` and `version` per mentorship (unique on `mentorshipId`) |
| `mentorship_lifecycle_events` | Append-only history |

No existing data changes. If `autoIndex` is off in an environment, create the two unique indexes before use.

## Known gaps

- **No HTTP routes.** There is no mentorship aggregate yet to attach a route to, and the permission matrix that maps users
  to `owner` and `mentee` for a given mentorship (MENTOR-003) is separate work. `MentorshipLifecycleModule` exports
  `MentorshipLifecycleService` for those features to call; a REST surface should be added with them.
- **State and audit row are two writes.** The state update is guarded and atomic; the audit row is written right after.
  A crash between the two leaves a correct state with a missing audit row. Writing both in one transaction, or through the
  outbox, is the follow-up.
- **Telemetry.** Errors carry stable codes; no metrics are emitted yet.
- **Other repositories.** The matching MENTOR-004 work in the other ChainVerse repositories should use the same state
  names and transition table.

## Capstone proposal lifecycle integration (CAPSTONE-035/036/037)

The capstone and research-project workspace reuses the same lifecycle discipline as mentorship: a closed transition
table, deny-by-default authorization, idempotent retries and stable error codes. The three Proposals-track work items
below attach to the proposal lifecycle rather than introducing a second state machine.

### CAPSTONE-035 — configurable proposal questions

- **Versioned questions.** Call owners define typed questions (text, number, date, single/multi choice, file reference)
  with validation rules, help text, ordering and conditional visibility. Each edit creates a new immutable question-set
  version; a proposal pins the version it was submitted against.
- **Stale versions.** Submitting or editing against a superseded question-set version is rejected with a stable
  conflict error rather than silently re-validating against the new version. Drafts may be re-bound to the current
  version explicitly.
- **Safe rendering.** Question labels, help text and option values are returned as data, never as markup; clients render
  them. Answers are validated server-side against the pinned version, so a client cannot bypass conditional visibility.
- **Authorization.** Only the call owner (or an admin) may publish a question-set version. Answers are readable only by
  the proposal owner and the reviewers/administrators the call's access policy allows.

### CAPSTONE-036 — proposal evidence attachments

- **Constrained references.** Attachments are references to objects in the approved storage backend, not inline
  payloads. Each carries a purpose, consent record, malware-scan state, access policy, retention period, integrity
  metadata (size, content type, checksum) and a deletion status.
- **Scan gating.** An attachment in a pending or failed scan state cannot be used to satisfy a required question or
  eligibility rule. Deletion is a soft state change first; the object is removed by a background job after retention.
- **Privacy.** Attachment contents, checksums and storage keys never appear in audit records or logs; audit rows carry
  only the attachment id, purpose and state change.

### CAPSTONE-037 — eligibility preflight

- **Preflight before submission.** Before a proposal is submitted, the current call rules are evaluated and the result
  is `pass`, `fail` or `needs_information`, with safe explanations and remediation hints. Preflight is read-only and
  idempotent: repeating it never mutates the proposal or creates side effects.
- **Stale rules.** Preflight results record the call-rule version they were computed against. Submission re-checks that
  version and rejects a stale result with a stable conflict error, so a rule change cannot be bypassed by a cached pass.
- **Explanations.** Failure reasons are stable codes plus non-sensitive text; they must not echo private answer values
  or attachment metadata.

### Lifecycle placement

Proposal drafts may be edited, preflighted and have attachments added or removed. Submission requires a passing
preflight against the current call-rule version and a complete, validated answer set for the pinned question-set
version. Once submitted, the proposal follows the documented review lifecycle; invalid or stale transitions return the
same stable error families used above (forbidden transition, insufficient permissions, validation failure, conflict).

### Dependencies, rollout and rollback

- **Dependencies.** The proposal aggregate and its permission matrix (who is owner, reviewer or admin for a call),
  the call-rule/eligibility evaluator, the approved object-storage integration with a malware scanner, and the audit
  collection used by the lifecycle events.
- **Rollout.** Ship persistence and indexes first, then the question-set versioning, then attachments, then preflight
  enforcement at submission. Each step is additive; existing proposals without a pinned question-set version are
  treated as legacy and remain submittable until the call opts in.
- **Rollback.** Question-set versions and attachment records are append-only, so rolling back the feature flags stops
  new writes without deleting history. Preflight enforcement can be disabled per call to restore the previous
  submission path; stale-version conflicts remain enforced for data already written.
- **Privacy boundaries.** Proposal answers, evidence contents and eligibility explanations stay off public ledgers and
  out of logs; audit records contain identifiers, states and stable codes only.
- **Other repositories.** The matching CAPSTONE-035, CAPSTONE-036 and CAPSTONE-037 work in the other ChainVerse
  repositories must use the same question types, attachment states, preflight result values and error codes documented
  here.
