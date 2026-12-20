# Conflict-of-interest detection (MENTOR-040 / CAPSTONE-045)

Backend work for the cross-repository **CAPSTONE-045** work item (Teams track) and
the mentorship-scoped **MENTOR-040** item. Code lives in
`src/mentorship/conflicts/` and is registered as `ConflictModule` in
`src/app.module.ts`.

## Purpose

Check supervision, grading, employment, sponsor, financial, family and declared
relationship conflicts before **proposal activation** and before **review
assignment**:

- The pure evaluator in `domain/conflict.evaluator.ts` returns a deterministic
  outcome (`clear`, `potential`, `hard`) and public-safe findings. Shared
  organization is *potential*; reporting, review and financial relationships
  are *hard* blockers; declared relationships use the declarant's severity.
- Checks are immutable and **versioned**: a retry of identical input returns
  the same row (`inputHash` unique key), while changed input creates the next
  `checkVersion`. The rules version is recorded on every row.
- Explanations are available to authorized actors (staff and the two
  participants) as codes plus generic messages; private free text is kept in
  `privateNotes` and is staff-only.
- **Hard conflicts block activation**. `assertActivatable()` is the integration
  point for proposal activation and returns structured `blockingCodes` on
  `MENTOR_CONFLICT_OF_INTEREST`.
- **Hard conflicts block review assignment**. `assertAssignable()` is the
  integration point for the review queue and returns the same structured
  `blockingCodes` on `MENTOR_CONFLICT_OF_INTEREST`; a reviewer with a hard
  finding cannot be assigned to the proposal until a waiver is approved.
- **Waivers require separate approval**. A waiver request is one append-only
  version; approval/rejection is a new version written by a different staff
  member (`BIZ_SEPARATION_OF_DUTIES` otherwise). `BIZ_OVERRIDE_ALREADY_RESOLVED`
  and `MENTOR_STALE_VERSION` guard duplicate or stale decisions.

## Relationship sources checked

The evaluator inspects the following relationship sources, each mapped to a
category and a default severity:

| Source | Category | Default severity |
|---|---|---|
| Supervision (advisor/mentee) | `supervision` | `hard` |
| Grading / assessment | `grading` | `hard` |
| Employment (same employer, manager/report) | `employment` | `hard` |
| Sponsor (funding/sponsorship) | `sponsor` | `hard` |
| Financial (equity, payments, grants) | `financial` | `hard` |
| Family / close personal | `family` | `hard` |
| Shared organization | `organization` | `potential` |
| Declared relationship | `declared` | declarant-supplied |

Only codes, categories, severities and generic messages are persisted in
findings. Relationship payloads (names, notes, free text) are never written to
audit records or logs.

## Gates

- **Activation gate** — `ConflictService.assertActivatable(proposalId)` must be
  called before a proposal transitions to `accepted`. A `hard` outcome rejects
  the transition with `MENTOR_CONFLICT_OF_INTEREST` and `blockingCodes`.
- **Review-assignment gate** — `ConflictService.assertAssignable(proposalId,
  reviewerId)` must be called before a reviewer is added to the review queue.
  A `hard` outcome rejects assignment with `MENTOR_CONFLICT_OF_INTEREST` and
  `blockingCodes`.

Both gates reject stale checks (`MENTOR_STALE_VERSION`) when the recorded
`checkVersion` is older than the current proposal state, and both are
idempotent under retries.

## Stable error codes

| Code | Meaning |
|---|---|
| `MENTOR_CONFLICT_OF_INTEREST` | Hard conflict blocks the transition/assignment; `blockingCodes` lists findings |
| `MENTOR_STALE_VERSION` | Check or waiver version is stale relative to current state |
| `MENTOR_ACCESS_DENIED` | Caller is not authorized for the proposal/check |
| `BIZ_SEPARATION_OF_DUTIES` | Waiver decision attempted by the requester |
| `BIZ_OVERRIDE_ALREADY_RESOLVED` | Waiver already approved/rejected |

## Dependencies

- `src/mentorship/review-queue/schemas/conflict-declaration.schema.ts` holds
  the existing reviewer COI declaration; this feature complements it with
  participant-level checks rather than replacing it.
- `MentorshipTelemetry` (via `MetricsModule`) for `mentorship_conflict_*`
  counters; `ConflictAccessPolicy` for deny-by-default authorization.
- Mentorship proposal activation should call `ConflictService.assertActivatable()`
  before transitioning to `accepted`; the review queue should call
  `ConflictService.assertAssignable()` before assigning a reviewer.

## Authorization

- Deny-by-default via `ConflictAccessPolicy`: participants may check and
  explain only their own proposal; staff inspection is explicit and recorded.
- All other callers are denied with `MENTOR_ACCESS_DENIED` and a telemetry
  counter.
- Tenant boundaries are enforced on every read and write; cross-tenant access
  is denied.
- Staff inspection does not bypass hard-block logic — a waiver is still
  required for activation or assignment.

## Privacy boundary

- Findings contain only codes, categories, severities and generic messages.
  Declared relationship notes, waiver reasons and decision notes are private
  to staff and never included in participant-facing views.
- Audit records contain no private relationship payloads — only codes,
  categories, severities, actor ids and timestamps.
- Private free text is kept in `privateNotes` and is staff-only.
- Private proposal, research, identity, safety and financial content stays off
  public ledgers and logs.

## Rollout and rollback

- Additive: two new collections and new routes. No existing schema is changed.
- Rollback: remove `ConflictModule` from `AppModule`; collections can remain
  unreferenced. Any caller of `assertActivatable()` or `assertAssignable()`
  should be removed or made optional at the same time.
- Monitor `mentorship_conflict_check_total`, `mentorship_conflict_waiver_*`
  and authz denials. A spike in hard outcomes or self-approval denials is a
  signal to review the waiver policy.
- `CONFLICT_RULES_VERSION` must be bumped when evaluation rules change so old
  checks stay explainable under the rules that produced them.

## Endpoint list

| Method | Route | Who |
|---|---|---|
| `POST` | `/mentorship/conflicts/checks` | participant (own proposal) or staff — record a versioned check |
| `GET` | `/mentorship/conflicts/checks/:id/explanation` | participant (own) or staff — public explanation; private notes staff-only |
| `GET` | `/mentorship/conflicts/proposals/:proposalId/activation-readiness` | participant or staff — hard-conflict gate |
| `POST` | `/mentorship/conflicts/waivers/request` | participant or staff — request a waiver for a hard finding |
| `POST` | `/mentorship/conflicts/waivers/:proposalId/:findingCode/decide` | staff, not the requester — append approval/rejection |

## Cross-repository CAPSTONE-045 work

This backend implementation is the Teams-track half of **CAPSTONE-045**. The
corresponding work in the other repositories covers:

- **Frontend**: conflict-check UI, activation-readiness banner, waiver request
  and decision flows, and review-assignment conflict warnings.
- **Contracts/OpenAPI**: shared schemas for findings, explanations and waiver
  decisions, kept in sync with the endpoint list above.
- **Infrastructure/ops**: telemetry dashboards for `mentorship_conflict_*`
  counters and alerting on authz denials.

## Testing

Pure evaluator, DTO validation, service (idempotency, privacy, activation,
review-assignment and waiver separation of duties), authorization and
controller delegation specs are included. Tests were not run locally per the
task instructions.