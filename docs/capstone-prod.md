# CAPSTONE-047 — Team Membership Changes (Backend)

Operational documentation for team membership lifecycle support in `chainVerse-backend`.

- **Shared work item:** CAPSTONE-047 (Teams track)
- **Repository:** `Gen-x-academy/chainVerse-backend`
- **Audit baseline:** `main` @ `7a9da5db9425007a847c3b1421c4c567b56f9fae` (audited 2026-11-18)
- **Status:** Backend implementation + operational runbook

> Revalidate this document against the latest `main` before rollout. All identifiers, metric names, and event names below are the contract used by the implementation and by the other repositories listed in [Cross-repository coordination](#cross-repository-coordination).

---

## 1. Scope

Team membership changes are the mutations that alter who belongs to a team and in what capacity:

| Operation | Endpoint (see OpenAPI) | Description |
| --- | --- | --- |
| Join | `POST /v1/teams/{teamId}/memberships` | Add a member (self-join via invite, or admin add). |
| Leave | `POST /v1/teams/{teamId}/memberships/{membershipId}/leave` | Member-initiated exit. |
| Remove | `DELETE /v1/teams/{teamId}/memberships/{membershipId}` | Admin-initiated removal. |
| Role change | `PATCH /v1/teams/{teamId}/memberships/{membershipId}` | Change `role` (`owner`, `admin`, `member`, `reviewer`, `viewer`). |
| Substitute | `POST /v1/teams/{teamId}/memberships/{membershipId}/substitute` | Replace an active member with a successor, preserving history. |
| Effective dates | `effectiveFrom` / `effectiveTo` on create/patch | Schedule future joins, leaves, removals, and role changes. |

Out of scope for this work item: team creation/deletion, invitation delivery mechanics (owned by the Notifications track), and funding ledger mutations (owned by the Finance track). Membership changes may *reference* funding and review records but never mutate them.

---

## 2. Domain model

### 2.1 Membership record

```
TeamMembership {
  id                 uuid            // stable membership identity
  teamId             uuid            // tenant-scoped team
  userId             uuid            // subject
  role               enum            // owner | admin | member | reviewer | viewer
  status             enum            // pending | active | scheduled | ended | revoked
  effectiveFrom      timestamptz     // inclusive
  effectiveTo        timestamptz?    // exclusive; null = open-ended
  predecessorId      uuid?           // set on substitution successor
  successorId        uuid?           // set on substitution predecessor
  endReason          enum?           // left | removed | substituted | expired
  version            int             // optimistic concurrency token
  createdAt / updatedAt
}
```

### 2.2 Lifecycle

```
            ┌─────────┐  activate (effectiveFrom <= now)
 create ───▶│ pending │──────────────┐
            └─────────┘              ▼
                              ┌────────────┐   role change   ┌────────────┐
                              │  scheduled │────────────────▶│   active   │
                              └────────────┘                 └────────────┘
                                     │                          │  │  │
                                     │ effectiveFrom reached    │  │  └─▶ leave / remove / expire
                                     ▼                          │  │
                                 ┌────────┐   substitute        │  ▼
                                 │ active │─────────────────────┼─▶ ┌─────────┐
                                 └────────┘                     │   │  ended  │
                                                                │   └─────────┘
                                                                └─▶ ┌─────────┐
                                                                    │ revoked │
                                                                    └─────────┘
```

Rules enforced by the domain layer:

1. **Single active membership per (teamId, userId).** A user may hold at most one non-terminal membership per team. Re-joining after `ended`/`revoked` creates a *new* membership row; the old row is never mutated back to active.
2. **Ownership protection.** A team must always retain at least one `active` `owner` at every instant in the timeline. Any transition that would leave zero owners (leave, remove, role change away from `owner`, expiry, substitution without an owner successor) is rejected with `TEAM_LAST_OWNER_PROTECTED` (409).
3. **Ownership transfer is explicit.** Promoting a new owner and demoting the previous owner must be done as two ordered operations, or atomically via substitution. The API never implicitly transfers ownership.
4. **Funding protection.** If the team has an open funding reservation or an unsettled transfer referencing a member, removal/leave of that member is rejected with `TEAM_MEMBER_HAS_OPEN_FUNDING` (409) unless the caller supplies `reassignTo` (a valid active member) or the funding is settled. Membership code never writes to funding tables; it only reads a projection.
5. **Review history protection.** Review assignments and decisions are immutable. Removing or substituting a member does **not** delete or reassign historical reviews; the membership row is retained with `status = ended` and `endReason`, and review records keep pointing at the original `membershipId`. New reviews must be assigned to an `active` membership.
6. **Effective dates.** `effectiveFrom` defaults to `now()`. `effectiveTo` must be strictly greater than `effectiveFrom`. Scheduled transitions are materialized by the background processor (§6). A transition whose effective time is already in the past at request time is applied immediately (subject to the same rules).
7. **Substitution.** `substitute` atomically ends the predecessor (`endReason = substituted`, `effectiveTo = effectiveFrom` of successor) and creates the successor with `predecessorId` set. The successor inherits the predecessor's role unless `role` is explicitly provided. Substitution is rejected if the successor already has an active membership (`TEAM_MEMBERSHIP_CONFLICT`, 409).
8. **Stale transitions.** Every mutating request carries `If-Match: <version>` (or `version` in the body). A mismatch returns `TEAM_MEMBERSHIP_STALE_VERSION` (409) with the current version in the error details. Transitions against a terminal membership return `TEAM_MEMBERSHIP_TERMINAL` (409).

### 2.3 Stable error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `TEAM_MEMBERSHIP_INVALID_INPUT` | 400 | Malformed body, bad dates, unknown role. |
| `TEAM_MEMBERSHIP_FORBIDDEN` | 403 | Caller lacks the required capability. |
| `TEAM_MEMBERSHIP_NOT_FOUND` | 404 | Membership does not exist **or is outside the caller's tenant**. |
| `TEAM_MEMBERSHIP_CONFLICT` | 409 | Duplicate active membership / successor already a member. |
| `TEAM_MEMBERSHIP_STALE_VERSION` | 409 | Optimistic concurrency failure. |
| `TEAM_MEMBERSHIP_TERMINAL` | 409 | Transition attempted on an ended/revoked membership. |
| `TEAM_LAST_OWNER_PROTECTED` | 409 | Transition would leave the team with no owner. |
| `TEAM_MEMBER_HAS_OPEN_FUNDING` | 409 | Open funding references the member. |
| `TEAM_MEMBERSHIP_IDEMPOTENCY_MISMATCH` | 422 | Same idempotency key, different request payload. |
| `TEAM_MEMBERSHIP_DEPENDENCY_UNAVAILABLE` | 503 | Downstream dependency (funding projection, notifications) unavailable. |

Errors are returned in the standard envelope `{ "error": { "code", "message", "details" } }`. `details` never contains PII, tokens, or free-text payloads.

---

## 3. Authorization model

Authorization is **deny-by-default**. Every route resolves a capability check before touching the domain layer; there is no implicit "authenticated ⇒ allowed" path.

### 3.1 Capabilities

| Capability | owner | admin | member | reviewer | viewer |
| --- | :---: | :---: | :---: | :---: | :---: |
| `team.membership.read` | ✅ | ✅ | ✅ (self + roster) | ✅ | ✅ |
| `team.membership.join` (self) | ✅ | ✅ | ✅ | ✅ | ✅ |
| `team.membership.leave` (self) | ✅ | ✅ | ✅ | ✅ | ✅ |
| `team.membership.add` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `team.membership.remove` | ✅ | ✅ (not owners) | ❌ | ❌ | ❌ |
| `team.membership.role.change` | ✅ | ✅ (not to/from `owner`) | ❌ | ❌ | ❌ |
| `team.membership.role.change.owner` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `team.membership.substitute` | ✅ | ✅ (not owners) | ❌ | ❌ | ❌ |
| `team.membership.schedule` | ✅ | ✅ | ❌ | ❌ | ❌ |

Additional constraints:

- **Self-service only for self.** `join`/`leave` operate on the caller's own `userId`; supplying another `userId` requires `team.membership.add` / `team.membership.remove`.
- **No privilege escalation.** A caller cannot grant a role higher than their own, and `admin` cannot create, remove, or demote an `owner`.
- **Reviewer isolation.** `reviewer` memberships are read-only with respect to membership mutations; they exist to anchor review history.
- **Service-to-service calls** use the same capability table with a scoped service principal; the principal's tenant is bound at token issuance and cannot be overridden by request parameters.

### 3.2 Tenant isolation

- Every membership row carries `teamId`, and every team carries `tenantId`. All queries are issued through the tenant-scoped repository, which injects `tenant_id = :callerTenant` into the `WHERE` clause. There is no unscoped membership query in application code.
- Cross-tenant access returns `TEAM_MEMBERSHIP_NOT_FOUND` (404), not 403, to avoid confirming existence of foreign resources.
- Background jobs iterate per tenant and re-assert the tenant on every row they touch; a job that observes a tenant mismatch aborts the batch and emits `team_membership.tenant_mismatch` (see §7).
- Database-level defense in depth: row-level security policies on `team_memberships` keyed on `current_setting('app.tenant_id')`, enabled in all environments.

---

## 4. Idempotency and concurrency

### 4.1 Idempotency

All mutating membership endpoints accept `Idempotency-Key` (UUIDv4, required for `POST`/`PATCH`/`DELETE` from clients; optional but honored for service callers).

- Keys are stored in `idempotency_keys` scoped by `(tenantId, principalId, route, key)` with the request fingerprint (method + path + canonicalized body hash) and the stored response.
- Replay with the same key and same fingerprint returns the **original** status and body, with header `Idempotent-Replay: true`. No side effects are re-executed.
- Replay with the same key and a **different** fingerprint returns `TEAM_MEMBERSHIP_IDEMPOTENCY_MISMATCH` (422).
- Keys expire after 24 hours (configurable via `MEMBERSHIP_IDEMPOTENCY_TTL`). Expired keys are purged by the background sweeper.
- Idempotency records store only the response envelope and fingerprint — never request bodies containing PII.

### 4.2 Concurrency

- **Optimistic locking.** `team_memberships.version` is incremented on every mutation; `UPDATE ... WHERE id = ? AND version = ?` returning 0 rows maps to `TEAM_MEMBERSHIP_STALE_VERSION`.
- **Unique partial index.** `UNIQUE (team_id, user_id) WHERE status IN ('pending','scheduled','active')` guarantees at the database level that concurrent joins cannot duplicate a membership. A unique-violation is translated to `TEAM_MEMBERSHIP_CONFLICT`.
- **Owner invariant under concurrency.** Owner-count checks run inside the same transaction as the mutation, with the team row locked via `SELECT ... FOR UPDATE` on `teams` to serialize owner-affecting transitions. This prevents two concurrent "last owner leaves" requests from both succeeding.
- **Substitution atomicity.** Predecessor end + successor create occur in one transaction; a failure in either rolls back both.
- **Scheduled transitions** are claimed with `SELECT ... FOR UPDATE SKIP LOCKED` so multiple workers never apply the same transition twice; each transition row carries a `processed_at` guard and a unique `(membership_id, transition_type, effective_at)` constraint.

### 4.3 Retry semantics

- Clients may retry any 5xx or 409 `TEAM_MEMBERSHIP_STALE_VERSION` with a fresh `If-Match` after re-reading the membership. Retries of 4xx validation errors are not expected to succeed and are not retried by the SDK.
- Background processing retries with exponential backoff (base 5s, cap 15 min, max 8 attempts) and then dead-letters (§6.3).

---

## 5. Persistence

### 5.1 Tables

| Table | Purpose | Notes |
| --- | --- | --- |
| `team_memberships` | Membership rows (§2.1). | RLS on `tenant_id`; partial unique index on active states; `version` column. |
| `team_membership_transitions` | Scheduled/effective-dated transitions. | `(membership_id, transition_type, effective_at)` unique; `processed_at`, `attempts`, `last_error_code`. |
| `team_membership_events` | Append-only audit/outbox. | See §5.2. |
| `idempotency_keys` | Idempotency records (§4.1). | TTL-swept. |

### 5.2 Audit and outbox

Every accepted mutation writes, in the **same transaction**, one row to `team_membership_events`:

```
{
  eventId, tenantId, teamId, membershipId, actorId, actorType,
  action,            // membership.joined | membership.left | membership.removed |
                     // membership.role_changed | membership.substituted |
                     // membership.scheduled | membership.activated | membership.expired
  fromState, toState,
  effectiveAt, recordedAt,
  requestId, idempotencyKeyHash,
  metadata           // non-sensitive: role names, reason enum, predecessor/successor ids
}
```

The table doubles as a transactional outbox: a relay publishes rows to the event bus after commit. Audit rows contain **no** email addresses, display names, tokens, IP addresses, or free-text reasons — only enum values and opaque identifiers. `idempotencyKeyHash` is a SHA-256 of the key, not the key itself.

---

## 6. Background processing

### 6.1 Scheduled transitions

A worker (`membership-transition-worker`) polls `team_membership_transitions` for rows with `effective_at <= now()` and `processed_at IS NULL`, claims them with `FOR UPDATE SKIP LOCKED`, and applies each through the same domain service used by the API (so all invariants — last-owner, funding, terminal-state — are re-checked at apply time).

- **Batch size:** 200 rows per tick (configurable `MEMBERSHIP_TRANSITION_BATCH`).
- **Tick interval:** 15s (configurable `MEMBERSHIP_TRANSITION_INTERVAL_MS`).
- **Apply-time revalidation:** if a scheduled transition is no longer valid (e.g. the member was removed in the meantime, or the team lost its other owner), the transition is marked `processed_at` with `last_error_code` set and an audit event `membership.transition_rejected` is emitted. It is **not** retried, because the state has moved on.
- **Clock skew:** transitions use database time (`now()` in the transaction), not worker time.

### 6.2 Expiry

Memberships with `effectiveTo <= now()` and `status = active` are transitioned to `ended` with `endReason = expired` by the same worker. Expiry of the last owner is blocked by the owner invariant and surfaces as `membership.transition_rejected` with `TEAM_LAST_OWNER_PROTECTED`; operators must intervene (see §9).

### 6.3 Dead-lettering

After 8 failed attempts a transition is moved to `team_membership_transitions_dlq` with the last error code and attempt count. DLQ depth is exported as a metric (§7) and alerts at > 0 for 10 minutes. Replay is a manual operator action (`npm run membership:replay-dlq -- --id <transitionId>`), which resets `attempts` and `processed_at` after the underlying dependency is healthy.

### 6.4 Idempotency sweeper

A daily job deletes `idempotency_keys` older than `MEMBERSHIP_IDEMPOTENCY_TTL`. It is safe to run concurrently with request handling.

---

## 7. Observability

### 7.1 Metrics

All metrics are prefixed `chainverse_team_membership_` and carry low-cardinality labels only (`operation`, `outcome`, `error_code`, `role`, `tenant_tier`). **Never** label by `userId`, `teamId`, or `membershipId`.

| Metric | Type | Labels | Purpose |
| --- | --- | --- | --- |
| `..._requests_total` | counter | `operation`, `outcome`, `error_code` | Request volume and error mix. |
| `..._request_duration_seconds` | histogram | `operation` | Latency SLO (p95 < 300ms, p99 < 800ms). |
| `..._transitions_applied_total` | counter | `transition_type`, `outcome` | Scheduled transition throughput. |
| `..._transitions_rejected_total` | counter | `transition_type`, `error_code` | Invariant rejections at apply time. |
| `..._dlq_depth` | gauge | — | Dead-letter backlog. |
| `..._idempotent_replays_total` | counter | `operation` | Replay rate (client retry health). |
| `..._stale_version_conflicts_total` | counter | `operation` | Concurrency pressure. |
| `..._dependency_errors_total` | counter | `dependency` | Funding projection / notification failures. |

### 7.2 Structured events

Emitted to the event bus (and mirrored to logs at `info`):

- `team_membership.changed` — `{ eventId, tenantId, teamId, membershipId, action, fromRole, toRole, effectiveAt }`
- `team_membership.transition_rejected` — adds `errorCode`
- `team_membership.tenant_mismatch` — `{ jobId, expectedTenantId }` (no row identifiers)

Consumers (Notifications, Finance, Research, Audit) subscribe to `team_membership.changed` and must treat it as at-least-once; dedupe on `eventId`.

### 7.3 Logging and tracing

- Logs are structured JSON with `requestId`, `traceId`, `tenantId`, `operation`, `outcome`, `errorCode`. `userId` and `membershipId` are logged as truncated hashes (`sha256[:12]`) only.
- No request bodies, no headers other than `Idempotency-Key` hash, no PII.
- OpenTelemetry spans wrap each request and each worker batch; span attributes follow the same minimization rules.

### 7.4 Alerts

| Alert | Condition | Runbook |
| --- | --- | --- |
| Membership error rate | `requests_total{outcome="error"}` > 2% for 5m | §9.1 |
| DLQ non-empty | `dlq_depth > 0` for 10m | §9.2 |
| Transition lag | oldest unprocessed transition > 5m old | §9.3 |
| Dependency failures | `dependency_errors_total` rate > 1/s for 5m | §9.4 |

---

## 8. Privacy boundaries

- **Public ledgers:** membership data is **never** written to any public blockchain or public ledger. Team rosters, roles, and effective dates are private workspace data.
- **Logs and metrics:** no PII, no free-text, no raw identifiers in metric labels; identifiers in logs are hashed and truncated.
- **Audit records:** enum values and opaque IDs only (§5.2). Audit retention follows the platform audit policy (default 400 days); membership rows themselves are retained indefinitely to preserve review history.
- **Review and research content:** review decisions, proposal text, and research artifacts are out of scope for this module and are never copied into membership events.
- **Financial content:** funding references are read as opaque IDs from a projection; amounts, balances, and counterparties never appear in membership payloads, events, or logs.
- **Identity:** email addresses and display names are resolved at read time from the Identity service; they are not persisted in membership tables. Deletion of an identity leaves the membership row with a tombstoned `userId` reference and preserved history.
- **Data subject requests:** erasure requests anonymize identity fields in the Identity service; membership history is retained under the legitimate-interest/audit basis and is documented in the privacy notice.

---

## 9. Operational runbook

### 9.1 Elevated error rate
Check `..._requests_total{outcome="error"}` by `error_code`. `TEAM_MEMBERSHIP_DEPENDENCY_UNAVAILABLE` points to §9.4; `TEAM_MEMBERSHIP_STALE_VERSION` spikes indicate client retry storms — verify SDK backoff.

### 9.2 DLQ non-empty
Inspect `team_membership_transitions_dlq` for `last_error_code`. Fix the dependency, then replay with `npm run membership:replay-dlq -- --id <id>`. Replay is idempotent.

### 9.3 Transition lag
Check worker health and DB lock contention. If a batch is stuck, verify no long-running transaction holds `FOR UPDATE` locks on `teams`. Restarting the worker is safe; claims are transactional.

### 9.4 Dependency unavailable
Membership mutations that require the funding projection fail closed with 503. Notifications are best-effort: a notification failure does **not** roll back a committed membership change; the outbox relay retries. Verify the projection service and the outbox relay separately.

### 9.5 Stuck last-owner expiry
If a scheduled expiry of the last owner is rejected, the team remains with that owner. Operators must either promote a new owner or extend `effectiveTo` via the API. There is no direct DB intervention path; all fixes go through the audited API.

---

## 10. Rollout and rollback

### 10.1 Rollout

1. **Schema first.** Apply migrations (additive only: new tables, indexes, RLS policies). No destructive changes to existing tables.
2. **Dark launch.** Deploy with `MEMBERSHIP_CHANGES_ENABLED=false`. Routes return `TEAM_MEMBERSHIP_FORBIDDEN` (feature-flagged) while metrics and audit plumbing are verified.
3. **Canary.** Enable for an internal tenant tier (`tenant_tier=internal`) and run the integration + authorization suites against staging.
4. **Progressive enable.** Roll out by tenant tier (internal → beta → general) via the feature flag service. Watch error rate, DLQ depth, and stale-version conflicts at each step.
5. **Worker enablement.** Start `membership-transition-worker` only after the API flag is on for the target tier, so scheduled transitions are never applied before the API can serve them.

### 10.2 Rollback

- **Flag off.** Setting `MEMBERSHIP_CHANGES_ENABLED=false` immediately stops new mutations; reads continue. Already-scheduled transitions continue to be applied by the worker unless `MEMBERSHIP_TRANSITIONS_ENABLED=false` is also set.
- **Worker off.** Stopping the worker halts scheduled transitions; they remain queued and will apply when re-enabled. No data loss.
- **Schema.** Migrations are additive and forward-compatible; rollback of application code does not require schema rollback. If a schema rollback is unavoidable, drop the new tables only after confirming no audit retention obligation applies.
- **Data.** Membership rows created during rollout are valid domain state and are retained on rollback; they are simply not mutable while the flag is off.

---

## 11. Dependencies

| Dependency | Direction | Failure mode | Mitigation |
| --- | --- | --- | --- |
| Identity service | Read (resolve display names) | Read path degrades to ID-only display | Cached; never blocks mutations. |
| Funding projection | Read (open reservations/transfers) | Mutations fail closed with 503 | Circuit breaker; retry with backoff; alert §9.4. |
| Notifications service | Write (via outbox) | Membership change still commits | Outbox relay retries; at-least-once delivery. |
| Event bus | Write (via outbox) | Same as above | Outbox relay retries. |
| Feature flag service | Read | Defaults to **disabled** (fail closed) | Local cache with short TTL. |
| PostgreSQL | Read/Write | Hard failure | Standard HA; RLS enforced. |

---

## 12. Cross-repository coordination

CAPSTONE-047 spans multiple repositories. This backend repository owns the membership domain, persistence, authorization, and the `team_membership.changed` event contract. Corresponding work:

| Repository | CAPSTONE-047 responsibility | Contract with this repo |
| --- | --- | --- |
| `chainVerse-backend` (this repo) | Membership lifecycle, authorization, persistence, background transitions, audit/outbox, OpenAPI. | Source of truth for `team_membership.changed` and error codes. |
| `chainVerse-frontend` | Membership management UI, role pickers, effective-date scheduling, error-code handling. | Consumes OpenAPI; must send `Idempotency-Key` and `If-Match`; maps stable error codes to user messaging. |
| `chainVerse-contracts` | No on-chain membership state. | Confirms membership data stays off public ledgers (§8). |
| `chainVerse-notifications` | Delivery of join/leave/removal/role-change notices. | Subscribes to `team_membership.changed`; dedupes on `eventId`; must not echo private payloads. |
| `chainVerse-indexer` | No membership indexing. | Confirms no membership events are indexed from public chains. |
| `chainVerse-docs` | User-facing documentation of roles, ownership protection, and effective dates. | Mirrors §2 and §3 of this document. |

**Contract change process:** any change to event names, error codes, or capability names requires a coordinated PR across the consuming repositories and a version bump noted in this document.

---

## 13. Testing

The implementation ships with:

- **Unit tests** — domain rules (last-owner, funding guard, terminal state, effective-date validation, substitution atomicity), authorization capability matrix, error-code mapping.
- **Integration tests** — full request lifecycle against a real PostgreSQL with RLS enabled; idempotency replay and mismatch; optimistic-lock conflicts; concurrent join race (unique index); concurrent last-owner leave (row lock); scheduled transition application and rejection; DLQ and replay.
- **Authorization tests** — deny-by-default for every route, cross-tenant 404 behavior, privilege-escalation attempts, reviewer read-only enforcement, service-principal tenant binding.
- **Dependency-failure tests** — funding projection unavailable → 503; notification failure → commit preserved + outbox retry; feature flag unavailable → fail closed.
- **Contract tests** — OpenAPI schema validation for all membership routes and error envelopes.

Run locally with `npm run test:membership` (unit + integration) and `npm run test:membership:authz` (authorization matrix). CI runs all suites on every PR touching `src/modules/teams/membership/**` or the migrations.

---

## 14. OpenAPI and configuration reference

- **OpenAPI:** `docs/openapi/teams-membership.yaml` — documents all routes in §1, request/response schemas, `Idempotency-Key` and `If-Match` headers, and every error code in §2.3.
- **Configuration:**

| Variable | Default | Description |
| --- | --- | --- |
| `MEMBERSHIP_CHANGES_ENABLED` | `false` | Master flag for mutating routes. |
| `MEMBERSHIP_TRANSITIONS_ENABLED` | `false` | Enables the transition worker. |
| `MEMBERSHIP_TRANSITION_INTERVAL_MS` | `15000` | Worker tick interval. |
| `MEMBERSHIP_TRANSITION_BATCH` | `200` | Rows claimed per tick. |
| `MEMBERSHIP_IDEMPOTENCY_TTL` | `24h` | Idempotency key retention. |
| `MEMBERSHIP_DLQ_MAX_ATTEMPTS` | `8` | Attempts before dead-lettering. |
| `MEMBERSHIP_FUNDING_TIMEOUT_MS` | `2000` | Funding projection call timeout. |
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>
