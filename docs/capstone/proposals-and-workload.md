# Capstone Proposals and Workload — Operational Documentation

This document is the operational reference for the **Proposals** and **Teams** tracks of the capstone and research-project workspace in `chainVerse-backend`. It covers the following shared work items:

| Work item | Track | Capability |
| --- | --- | --- |
| **CAPSTONE-038** | Proposals | Submit proposals atomically |
| **CAPSTONE-039** | Proposals | Support proposal withdrawal and resubmission |
| **CAPSTONE-040** | Proposals | Show proposal history and status timeline |
| **CAPSTONE-046** | Teams | Enforce participant workload limits |

Each section below describes the domain rules, API surface, persistence, error contract, observability, and privacy boundaries for the capability. Cross-repository dependencies and rollout/rollback guidance are collected at the end.

---

## 1. Scope and shared invariants

All four capabilities share the following invariants. They are enforced in the service layer (not only in controllers) and are covered by unit, integration, and authorization tests.

1. **Deny-by-default authorization.** Every endpoint requires an authenticated principal and an explicit permission check. Missing permission checks fail closed. Roles are resolved per tenant; a principal with no membership in the target tenant receives `404` (not `403`) to avoid tenant enumeration.
2. **Tenant boundaries.** Every query is scoped by `tenantId` taken from the authenticated context, never from the request body or path. Cross-tenant identifiers are treated as not found.
3. **Stable, actionable errors.** Errors use a stable machine-readable `code`, a human-readable `message`, and a `details` object with field-level context where applicable. Error codes are part of the public contract and are not renamed without a deprecation cycle (see §8).
4. **Idempotency and concurrency safety.** Mutating endpoints accept an `Idempotency-Key` header. Replays with the same key and the same request fingerprint return the original response; replays with a different fingerprint return `409 idempotency_key_reuse`. Concurrent requests that would create duplicate side effects are serialized by database constraints and conditional updates, not by application-level locks alone.
5. **Audit records contain no private payloads.** Audit events record identifiers, actor, action, timestamps, and outcome codes only. They never contain proposal narrative text, research data, identity documents, safety reports, or financial details.
6. **No private content in logs or public ledgers.** Structured logs redact free-text proposal fields, contact details, and any field tagged `sensitive`. Nothing from these capabilities is written to a public ledger; on-chain anchors, where used, carry only opaque hashes and identifiers.

---

## 2. CAPSTONE-038 — Atomic proposal submission

### 2.1 Goal

Freeze the accepted form and call versions, validate every requirement, prevent duplicate active submissions, and record replay-safe intent.

### 2.2 Lifecycle state machine

A proposal moves through the following states. Transitions not listed here are rejected with `409 invalid_state_transition`.

```
draft ──submit──▶ submitted ──accept──▶ accepted ──▶ (project lifecycle)
  ▲                  │
  │                  ├──reject──▶ rejected (terminal)
  │                  │
  │                  └──withdraw──▶ withdrawn ──resubmit──▶ submitted (new revision)
  │
  └──edit (draft only)
```

| From | To | Trigger | Notes |
| --- | --- | --- | --- |
| `draft` | `draft` | edit | Allowed only while the call is open and the draft is not frozen. |
| `draft` | `submitted` | submit | Atomic; see §2.3. |
| `submitted` | `accepted` | reviewer decision | Requires reviewer permission and a recorded decision. |
| `submitted` | `rejected` | reviewer decision | Terminal for that revision. |
| `submitted` | `withdrawn` | withdraw | Subject to cutoffs; see §3. |
| `withdrawn` | `submitted` | resubmit | Creates a **new revision**; see §3.3. |

`accepted`, `rejected`, and `withdrawn` are terminal for a given revision. A resubmission always produces a new revision row linked to its predecessor; revisions are never mutated in place after submission.

### 2.3 Atomic submission

`POST /v1/tenants/{tenantId}/calls/{callId}/proposals/{proposalId}/submit`

Submission is a single database transaction that performs, in order:

1. **Load and lock** the proposal row (`SELECT ... FOR UPDATE`) and verify it is in `draft`.
2. **Freeze versions.** Resolve the currently accepted form version and call version and write them onto the submission snapshot:
   - `formVersionId` and `formVersionHash`
   - `callVersionId` and `callVersionHash`
   - `schemaSnapshot` (the normalized form schema at submission time)
   The snapshot is immutable. Later edits to the form or call do not alter a submitted proposal.
3. **Validate every requirement** against the frozen snapshot:
   - required fields present and well-typed;
   - conditional/branching rules evaluated against the frozen schema;
   - attachment references exist, belong to the tenant, and are not quarantined;
   - eligibility rules from the call version (team size, participant roles, academic period) are satisfied;
   - workload limits (CAPSTONE-046, §5) are satisfied, including pending reservations.
4. **Prevent duplicate active submissions.** A partial unique index enforces at most one active (`submitted`/`accepted`) proposal per `(tenantId, callId, ownerId)` and per `(tenantId, callId, teamId)`. A violation returns `409 duplicate_active_submission` with the conflicting proposal id in `details`.
5. **Record replay-safe intent.** Write an idempotency record keyed by `(tenantId, principalId, Idempotency-Key)` containing the request fingerprint and the resulting submission id. The record is written in the same transaction as the state change, so a crash cannot leave an intent without a submission or vice versa.
6. **Emit audit and outbox events** (`proposal.submitted`) in the same transaction. Downstream processing (notifications, indexing) is driven from the outbox, never from in-request side effects.

If any step fails, the transaction rolls back and no partial state is visible.

### 2.4 Validation error contract

| Code | HTTP | Meaning |
| --- | --- | --- |
| `validation_failed` | 422 | One or more fields failed validation. `details.fields[]` lists `path`, `code`, `message`. |
| `form_version_stale` | 409 | The draft was created against a form version that is no longer accepted. The client must reload the form and re-apply changes. |
| `call_closed` | 409 | The call is not accepting submissions at the current time. |
| `call_version_stale` | 409 | The call version changed in a way that invalidates the draft (e.g. eligibility rules). |
| `duplicate_active_submission` | 409 | An active submission already exists for this owner/team and call. |
| `workload_limit_exceeded` | 409 | See §5. `details.limit` names the limit that was hit. |
| `idempotency_key_reuse` | 409 | Same key, different request fingerprint. |
| `invalid_state_transition` | 409 | The proposal is not in a state that permits submission. |

### 2.5 Idempotency semantics

- Keys are scoped to `(tenantId, principalId)` and retained for 24 hours.
- A replay with an identical fingerprint returns the original `201`/`200` response body and status.
- A replay while the original request is still in flight returns `409 request_in_progress` with `Retry-After`.
- Keys are never reused across different endpoints.

---

## 3. CAPSTONE-039 — Withdrawal and resubmission

### 3.1 Goal

Allow withdrawal before configured cutoffs and linked resubmission only when policy permits, without copying stale consent or decisions.

### 3.2 Withdrawal

`POST /v1/tenants/{tenantId}/proposals/{proposalId}/withdraw`

Withdrawal is permitted only when **all** of the following hold:

- the proposal is in `submitted` (not `accepted`, not already `withdrawn`);
- the current time is before the call's `withdrawalCutoffAt`;
- the call version's `allowWithdrawal` flag is true;
- the actor holds `proposal:withdraw` for the proposal (owner, or team lead with the team's consent recorded).

Cutoff evaluation uses server time in UTC. A request that arrives at or after `withdrawalCutoffAt` is rejected with `409 withdrawal_cutoff_passed` and `details.cutoffAt`.

Withdrawal is idempotent: withdrawing an already-withdrawn proposal returns `200` with the existing withdrawal record rather than an error, provided the actor is authorized. This makes client retries safe.

Withdrawal releases any workload reservations held by the proposal (see §5.4) in the same transaction.

### 3.3 Linked resubmission

`POST /v1/tenants/{tenantId}/proposals/{proposalId}/resubmit`

Resubmission creates a **new revision** linked to the withdrawn predecessor via `previousRevisionId`. Rules:

1. **Policy gate.** Resubmission is allowed only when the call version sets `allowResubmission` and the call is still open. Otherwise `409 resubmission_not_allowed`.
2. **No stale consent.** Consent records (participant consent, supervisor consent, ethics acknowledgements) are **not** copied. The new revision starts with no consent records and must collect fresh consent before it can be submitted. Attempting to submit without fresh consent returns `422 consent_required` with the list of required consent types.
3. **No stale decisions.** Reviewer decisions, scores, and comments from the predecessor are not copied and are not visible as part of the new revision's decision history. They remain attached to the predecessor revision and are visible only through the timeline (CAPSTONE-040) to principals with `proposal:history:read`.
4. **Content carry-over is explicit.** Narrative fields may be pre-filled from the predecessor as a convenience, but the new revision is created in `draft` and must pass full validation and atomic submission (§2.3) again. The frozen form/call version snapshot is re-resolved at the new submission time.
5. **Link integrity.** `previousRevisionId` must reference a revision in the same tenant and call that is in `withdrawn`. A resubmission chain is linear; branching from the same predecessor is rejected with `409 resubmission_already_exists`.
6. **Idempotency.** Resubmission honours `Idempotency-Key` with the same semantics as §2.5.

### 3.4 Error contract additions

| Code | HTTP | Meaning |
| --- | --- | --- |
| `withdrawal_cutoff_passed` | 409 | Withdrawal window closed. |
| `withdrawal_not_allowed` | 409 | Call policy forbids withdrawal. |
| `resubmission_not_allowed` | 409 | Call policy forbids resubmission or the call is closed. |
| `resubmission_already_exists` | 409 | A resubmission already exists for this predecessor. |
| `consent_required` | 422 | Fresh consent is required before submission. |

---

## 4. CAPSTONE-040 — Proposal history and status timeline

### 4.1 Goal

Present permission-filtered revisions, submissions, assignments, decisions, requests, and deadlines in stable chronological order.

### 4.2 Endpoint

`GET /v1/tenants/{tenantId}/proposals/{proposalId}/timeline`

Query parameters:

| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `types` | comma list | all permitted | Filter by event type, e.g. `revision,submission,assignment,decision,request,deadline`. |
| `from` / `to` | ISO-8601 | unbounded | Inclusive lower, exclusive upper bound on `occurredAt`. |
| `cursor` | opaque string | — | Keyset pagination cursor. |
| `limit` | integer | 50 | Max 200. |

### 4.3 Ordering and pagination

- Events are ordered by `(occurredAt ASC, sequence ASC, id ASC)`. `sequence` is a per-proposal monotonic counter assigned at write time inside the same transaction as the event, so ordering is stable even when two events share a timestamp.
- Pagination is keyset-based on the composite sort key, encoded in an opaque cursor. Cursors are signed and expire after 15 minutes; an expired or tampered cursor returns `400 invalid_cursor`.
- The response includes `items[]`, `nextCursor` (null when exhausted), and `asOf` (the server time used to evaluate permission and deadline visibility).

### 4.4 Permission filtering

Each event type has a required permission. Events the caller is not permitted to see are **omitted**, not redacted, and their omission does not change pagination totals in a way that leaks existence.

| Event type | Required permission |
| --- | --- |
| `revision` | `proposal:history:read` |
| `submission` | `proposal:history:read` |
| `withdrawal` | `proposal:history:read` |
| `assignment` | `proposal:history:read` |
| `decision` | `proposal:decision:read` |
| `request` | `proposal:request:read` |
| `deadline` | `proposal:history:read` |

Reviewer-only events (decisions, internal requests) are never visible to the proposal owner unless the call policy explicitly enables `decisionVisibility: owner`. When it does, only the decision outcome and timestamp are exposed — never reviewer identity or internal comments.

### 4.5 Payload minimization

Timeline items contain: `id`, `type`, `occurredAt`, `sequence`, `actorRef` (opaque reference, not name or email), `summaryCode` (a stable i18n key), and a small `metadata` object of non-sensitive identifiers. Narrative proposal text, attachments, consent documents, and reviewer comments are never included in timeline payloads; clients fetch those through their own permission-checked endpoints.

---

## 5. CAPSTONE-046 — Participant workload limits

### 5.1 Goal

Apply concurrent-project, weekly-time, academic-period, team-size, and supervision-capacity limits including pending reservations.

### 5.2 Limit types

| Limit | Scope | Config source | Default |
| --- | --- | --- | --- |
| `maxConcurrentProjects` | participant | tenant policy, overridable per call | 2 |
| `maxWeeklyHours` | participant | tenant policy | 20 |
| `maxAcademicPeriodLoad` | participant | tenant policy | 1 project per academic period |
| `maxTeamSize` | team | call version | 6 |
| `minTeamSize` | team | call version | 1 |
| `maxSupervisionCapacity` | supervisor | supervisor profile | 5 active supervisions |

Limits are resolved in precedence order: call version override → tenant policy → system default. The resolved value and its source are recorded on the reservation so later policy changes do not retroactively invalidate an accepted reservation.

### 5.3 Pending reservations

A **reservation** is a time-bounded hold on a participant's or supervisor's capacity. Reservations are created when:

- a proposal is submitted (holds capacity for the owner and team members until a decision);
- a team invitation is accepted (holds team-size and supervision capacity);
- a supervisor is assigned (holds supervision capacity).

Reservation states: `pending` → `confirmed` | `released` | `expired`.

- `pending` reservations **count toward all limits**. This is the core of the requirement: a participant with two pending submissions cannot submit a third even before any decision is made.
- Reservations carry `expiresAt`. A background sweeper transitions expired `pending` reservations to `expired` and releases capacity. The sweeper runs every 5 minutes and is idempotent.
- `confirmed` reservations (accepted proposals, active teams) count toward limits until the project ends.
- `released` reservations (withdrawn proposals, rejected proposals, removed members) do not count.

### 5.4 Enforcement

Enforcement happens inside the same transaction as the action that would consume capacity:

1. Acquire an advisory lock on the participant/supervisor capacity key (`pg_advisory_xact_lock`) to serialize concurrent consumption.
2. Sum active reservations (`pending` + `confirmed`) for the relevant scope and period.
3. Compare against the resolved limit.
4. If the limit would be exceeded, roll back and return `409 workload_limit_exceeded` with `details: { limit, scope, current, requested, reservationIds }`.

Because the lock and the insert are in one transaction, two concurrent submissions from the same participant cannot both succeed.

### 5.5 Error contract additions

| Code | HTTP | Meaning |
| --- | --- | --- |
| `workload_limit_exceeded` | 409 | A limit would be exceeded. `details.limit` is one of the limit names above. |
| `team_size_invalid` | 422 | Team size outside `[minTeamSize, maxTeamSize]`. |
| `supervision_capacity_exceeded` | 409 | Supervisor has no remaining capacity. |
| `reservation_expired` | 409 | The reservation backing this action expired before confirmation. |

### 5.6 Administrative endpoints

- `GET /v1/tenants/{tenantId}/participants/{participantId}/workload` — returns current usage per limit with the contributing reservation ids. Requires `workload:read`.
- `POST /v1/tenants/{tenantId}/reservations/{reservationId}/release` — manual release by an administrator. Requires `workload:admin`. Idempotent.

---

## 6. Dependencies

### 6.1 Internal

| Dependency | Used by | Notes |
| --- | --- | --- |
| Identity and membership service | all | Resolves principal, tenant membership, and roles. Failures are fail-closed: if membership cannot be verified, requests are rejected with `503 dependency_unavailable`. |
| Form and call versioning | 038, 039 | Provides accepted form/call versions and their hashes. |
| Attachment service | 038 | Validates attachment ownership and quarantine status. |
| Notification outbox | 038, 039, 046 | Consumes `proposal.submitted`, `proposal.withdrawn`, `proposal.resubmitted`, `reservation.*` events. |
| Audit service | all | Receives identifier-only audit events. |
| Academic calendar | 046 | Supplies academic-period boundaries for `maxAcademicPeriodLoad`. |

### 6.2 External

- **Object storage** for attachments (referenced, never proxied through these endpoints).
- **No public ledger dependency.** These capabilities do not write to any public chain. Any future anchoring must carry only opaque hashes and must be reviewed against §7.

### 6.3 Failure behaviour

| Dependency failure | Behaviour |
| --- | --- |
| Identity/membership unavailable | `503 dependency_unavailable`; no state change. |
| Form/call versioning unavailable | Submission fails with `503`; draft remains editable. |
| Attachment service unavailable | Submission fails with `503`; no partial submission. |
| Notification outbox unavailable | Submission still commits; events remain in the outbox and are delivered on recovery. |
| Audit service unavailable | Submission still commits; audit events are written to the local outbox and forwarded on recovery. Audit delivery is at-least-once and deduplicated by event id. |

---

## 7. Privacy boundaries

This section is normative. Any change that widens these boundaries requires a privacy review.

### 7.1 Never in logs

- Proposal narrative text, titles, or abstracts.
- Participant names, emails, phone numbers, addresses, or identity documents.
- Research data, datasets, or attachment contents.
- Safety reports or incident details.
- Financial details: budgets, funding amounts, bank or wallet details, payment references.
- Consent document contents.

Logs may contain: tenant id, proposal id, revision id, actor reference (opaque), event type, outcome code, latency, and error code.

### 7.2 Never in audit records

Audit records contain `eventId`, `tenantId`, `actorRef`, `action`, `targetType`, `targetId`, `occurredAt`, `outcomeCode`, and `requestId`. They never contain request or response bodies, field values, or free text.

### 7.3 Never on public ledgers

No proposal, research, identity, safety, or financial content is written to a public ledger. If a future integration anchors a submission, it anchors only a salted hash of the frozen snapshot, with the salt held server-side.

### 7.4 Data minimization in responses

- Timeline and list endpoints return identifiers and summary codes, not narrative content.
- Reviewer identity is withheld from owners unless call policy explicitly enables it.
- Workload endpoints return aggregate usage and reservation ids, not other participants' proposal content.

### 7.5 Retention

- Idempotency records: 24 hours.
- Expired reservations: retained 30 days for audit, then purged.
- Withdrawn revisions and their decisions: retained per tenant retention policy; never surfaced to unauthorized principals.

---

## 8. API and OpenAPI

All endpoints above are documented in `docs/openapi/capstone-proposals.yaml` (and the workload paths in `docs/openapi/capstone-workload.yaml`). The OpenAPI documents:

- request and response schemas, including the `Idempotency-Key` header;
- the full error envelope `{ code, message, details, requestId }`;
- every error code in §2.4, §3.4, and §5.5;
- pagination parameters and cursor semantics for the timeline.

Error codes are additive. Removing or renaming a code requires a deprecation notice in the OpenAPI description and a minimum two-release overlap.

---

## 9. Observability

### 9.1 Metrics

| Metric | Type | Labels |
| --- | --- | --- |
| `capstone_proposal_submit_total` | counter | `tenant`, `outcome` |
| `capstone_proposal_submit_duration_seconds` | histogram | `tenant` |
| `capstone_proposal_withdraw_total` | counter | `tenant`, `outcome` |
| `capstone_proposal_resubmit_total` | counter | `tenant`, `outcome` |
| `capstone_timeline_request_duration_seconds` | histogram | `tenant` |
| `capstone_workload_limit_rejections_total` | counter | `tenant`, `limit` |
| `capstone_reservation_sweeper_expired_total` | counter | — |
| `capstone_idempotency_replay_total` | counter | `tenant`, `endpoint` |

Label values are bounded enumerations or tenant ids; no user-supplied free text is used as a label.

### 9.2 Alerts

- `capstone_proposal_submit_total{outcome="error"}` rate above baseline for 10 minutes.
- `capstone_reservation_sweeper_expired_total` flat at zero while reservations exist (sweeper stalled).
- Outbox lag for `proposal.*` events above 5 minutes.
- `503 dependency_unavailable` rate above 1% for 5 minutes.

### 9.3 Tracing

Spans are created for submission, withdrawal, resubmission, timeline query, and workload enforcement. Span attributes use identifiers only and follow §7.1.

---

## 10. Rollout

1. **Schema first.** Apply additive migrations: new tables (`proposal_revisions`, `proposal_submissions`, `proposal_timeline_events`, `workload_reservations`, `idempotency_records`) and the partial unique index for duplicate-active prevention. Migrations are backward compatible; no column drops.
2. **Backfill.** Backfill timeline events for existing proposals from their current state. Backfill reservations for active proposals and teams. Backfill is idempotent and resumable, keyed by `(targetType, targetId, sequence)`.
3. **Shadow mode.** Deploy with `CAPSTONE_WORKLOAD_ENFORCEMENT=shadow`. Limits are evaluated and logged as `would_reject` metrics but not enforced. Run for at least one full academic-period boundary if possible.
4. **Enable enforcement.** Flip `CAPSTONE_WORKLOAD_ENFORCEMENT=enforce` per tenant via feature flag, starting with internal tenants. Monitor `capstone_workload_limit_rejections_total` and support tickets.
5. **Enable resubmission.** Enable `allowResubmission` per call version only after withdrawal has been live for a full call cycle.
6. **Timeline.** Timeline is read-only and can be enabled independently once backfill completes.

Feature flags: `CAPSTONE_PROPOSAL_SUBMIT_ATOMIC`, `CAPSTONE_WORKLOAD_ENFORCEMENT`, `CAPSTONE_TIMELINE_ENABLED`. All default to off in new environments.

---

## 11. Rollback

- **Feature flags first.** Disabling `CAPSTONE_WORKLOAD_ENFORCEMENT` reverts to shadow mode without a deploy. Disabling `CAPSTONE_TIMELINE_ENABLED` returns `404` for the timeline endpoint without affecting proposal state.
- **Submission atomicity** cannot be safely disabled once enabled, because non-atomic submission would allow duplicate active proposals. If a defect is found, roll back the application version rather than the flag, and keep the partial unique index in place.
- **Schema rollback.** Migrations are additive; rolling back the application does not require dropping tables. Dropping tables is a separate, later migration after the rollback window closes.
- **Data written during the incident.** Idempotency records and reservations are safe to leave in place. If a bad release created incorrect reservations, use `POST /reservations/{id}/release` rather than direct SQL, so audit records are preserved.
- **Outbox.** Events already written are delivered regardless of rollback; consumers must be idempotent by event id.

---

## 12. Corresponding work in sibling repositories

These capabilities are shared across repositories. The backend implements the authoritative state machine, persistence, and enforcement; sibling repositories must not duplicate those rules.

| Work item | This repository (`chainVerse-backend`) | Sibling repositories |
| --- | --- | --- |
| **CAPSTONE-038** | Atomic submission endpoint, frozen form/call version snapshots, duplicate-active index, idempotency records, validation error contract. | Frontend: form version staleness handling, idempotency key generation, error-code mapping. Contracts: shared error-code enum and submission snapshot schema. |
| **CAPSTONE-039** | Withdrawal cutoff enforcement, linked resubmission, consent and decision non-copying, reservation release. | Frontend: withdrawal cutoff display, resubmission flow that re-collects consent. Contracts: revision link schema and consent-required error. |
| **CAPSTONE-040** | Permission-filtered timeline endpoint, stable keyset ordering, payload minimization. | Frontend: timeline rendering with cursor pagination and permission-aware empty states. Contracts: timeline event type enum and summary codes. |
| **CAPSTONE-046** | Limit resolution, pending reservations, transactional enforcement, sweeper, admin endpoints. | Frontend: workload usage display and limit-exceeded messaging. Contracts: limit names and `workload_limit_exceeded` details schema. |

Coordination notes:

- Error codes in §2.4, §3.4, and §5.5 are the shared contract. Changes must be proposed in the contracts repository first and land here only after the enum is updated.
- The timeline `summaryCode` values are i18n keys owned by the frontend; the backend emits the key and never the translated string.
- Sibling repositories must treat `409` responses as actionable, not retryable, except where `Retry-After` is present.

---

## 13. Testing expectations

Each capability ships with:

- **Unit tests** for the state machine, limit resolution precedence, cutoff evaluation, and cursor encoding.
- **Integration tests** against a real database covering: successful submission, each validation failure, duplicate-active rejection, concurrent submission (two parallel requests, exactly one succeeds), idempotent replay, withdrawal before and after cutoff, resubmission without stale consent, timeline ordering with equal timestamps, and workload enforcement with pending reservations.
- **Authorization tests** for every endpoint: unauthenticated, wrong tenant, missing permission, and reviewer-vs-owner visibility on the timeline.
- **Dependency failure tests** simulating identity, form-versioning, attachment, and outbox outages, asserting the documented failure behaviour in §6.3.

---

## 14. Operational runbook quick reference

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Spike in `duplicate_active_submission` | Client retrying without idempotency key | Check client version; confirm idempotency key is sent. |
| Spike in `form_version_stale` | Form updated while drafts open | Expected after a form publish; notify affected users to reload. |
| `workload_limit_exceeded` unexpectedly | Pending reservations not expiring | Check sweeper metrics and outbox lag; run sweeper manually if stalled. |
| Timeline cursor errors | Cursor expired (>15 min) | Client should restart pagination from the first page. |
| Outbox lag on `proposal.*` | Notification consumer down | Events are durable; no data loss. Restore consumer and monitor drain. |
| Audit gaps | Audit service outage | Events are in the local outbox; verify forwarding after recovery. |