# Project Charters — Operational Documentation

**Work item:** CAPSTONE-049 (Governance track) — *Create project charters*
**Repository:** `Gen-x-academy/chainVerse-backend`
**Audit baseline:** `main` @ `7a9da5db9425007a847c3b1421c4c567b56f9fae` (2026-11-18)
**Status:** Implemented — validated APIs, domain rules, authorization, persistence, background processing, integrations, and observability.

> Revalidate this document against the latest `main` before relying on it. Private proposal, research, identity, safety, and financial content must never be written to public ledgers or logs.

---

## 1. Purpose and scope

A **project charter** is the governance record that authorizes a capstone or research project to begin. It captures, in a single versioned aggregate:

| Section | Captured fields |
| --- | --- |
| Scope | `scope.summary`, `scope.inScope[]`, `scope.outOfScope[]`, `scope.deliverables[]` |
| Outcomes | `outcomes.objectives[]`, `outcomes.successMetrics[]`, `outcomes.acceptanceCriteria[]` |
| Roles | `roles.sponsor`, `roles.owner`, `roles.contributors[]`, `roles.reviewers[]`, `roles.advisors[]` |
| Governance | `governance.decisionAuthority`, `governance.changeControl`, `governance.escalationPath`, `governance.reviewCadence` |
| Communication | `communication.channels[]`, `communication.cadence`, `communication.stakeholders[]` |
| Timeline | `timeline.startDate`, `timeline.endDate`, `timeline.milestones[]` |
| Funding | `funding.source`, `funding.budgetMinor`, `funding.currency`, `funding.approver` |
| IP | `ip.ownership`, `ip.licensing`, `ip.thirdPartyDependencies[]` |
| Data | `data.classification`, `data.sources[]`, `data.retention`, `data.residency` |
| Publication | `publication.intent`, `publication.venues[]`, `publication.embargoUntil` |
| Conduct | `conduct.codeVersion`, `conduct.acknowledgements[]` |
| Accepted terms | `terms.acceptedVersions[]` (term key → version, plus acceptance timestamp and actor) |

The charter is the **authoritative gate** for downstream capstone lifecycle actions (team formation, milestone submission, funding reservation, publication). Downstream modules must read the charter's `status` and `version` rather than re-deriving eligibility.

Out of scope for this module: team membership management, milestone grading, funding disbursement, and publication submission. Those modules consume charter state.

---

## 2. API endpoints

All endpoints are tenant-scoped. The tenant is derived from the authenticated principal's verified claim — **never** from a request body or query parameter. A mismatch between the principal's tenant and the addressed resource returns `404` (not `403`) to avoid cross-tenant existence disclosure.

Base path: `/v1/project-charters`

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| `POST` | `/v1/project-charters` | Create a charter in `draft` | `201` |
| `GET` | `/v1/project-charters` | List charters visible to the caller (cursor paginated) | `200` |
| `GET` | `/v1/project-charters/{charterId}` | Fetch a charter (redacted per caller role) | `200` |
| `PATCH` | `/v1/project-charters/{charterId}` | Update an editable section of a `draft`/`changes_requested` charter | `200` |
| `POST` | `/v1/project-charters/{charterId}/submit` | `draft` → `submitted` | `200` |
| `POST` | `/v1/project-charters/{charterId}/approve` | `submitted` → `approved` | `200` |
| `POST` | `/v1/project-charters/{charterId}/request-changes` | `submitted` → `changes_requested` | `200` |
| `POST` | `/v1/project-charters/{charterId}/activate` | `approved` → `active` | `200` |
| `POST` | `/v1/project-charters/{charterId}/amend` | `active` → `amending` (opens a new revision) | `200` |
| `POST` | `/v1/project-charters/{charterId}/suspend` | `active` → `suspended` | `200` |
| `POST` | `/v1/project-charters/{charterId}/resume` | `suspended` → `active` | `200` |
| `POST` | `/v1/project-charters/{charterId}/close` | `active`/`suspended` → `closed` | `200` |
| `POST` | `/v1/project-charters/{charterId}/withdraw` | `draft`/`submitted`/`changes_requested` → `withdrawn` | `200` |
| `GET` | `/v1/project-charters/{charterId}/revisions` | List immutable revision snapshots | `200` |
| `GET` | `/v1/project-charters/{charterId}/revisions/{revision}` | Fetch a specific revision snapshot | `200` |
| `GET` | `/v1/project-charters/{charterId}/events` | Audit/event timeline (redacted) | `200` |

### 2.1 Idempotency

Every mutating endpoint accepts `Idempotency-Key` (required on `POST`). Semantics:

- Keys are scoped to `(tenantId, principalId, route, key)` and retained for **24 hours**.
- A replay with the same key and an identical request fingerprint returns the **original response** (same status code and body) without re-executing side effects.
- A replay with the same key but a **different** request fingerprint returns `409 idempotency_key_reuse` with `details.originalRequestHash`.
- Concurrent requests with the same key are serialized by a unique constraint on the idempotency record; the loser waits on the in-flight record and then replays the winner's response. No duplicate charter, revision, decision, or notification is created.
- Idempotency records store only the request fingerprint (SHA-256 of canonicalized body + route + principal), the response status, and a **redacted** response body reference — never the raw private payload.

### 2.2 Optimistic concurrency

All state transitions and `PATCH` calls require `If-Match: "<version>"` (the charter's current `version`). A stale version returns:

```json
{
  "error": {
    "code": "charter_version_conflict",
    "message": "The charter was modified by another request.",
    "details": { "expectedVersion": 7, "currentVersion": 9 },
    "retryable": true
  }
}
```

`PATCH` also accepts `If-Match` on individual sections; section-level writes are merged under a row lock so concurrent edits to disjoint sections do not clobber each other, while concurrent edits to the same section fail with `charter_version_conflict`.

### 2.3 Stable error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `charter_not_found` | 404 | Unknown id, or id outside caller's tenant |
| `charter_invalid_transition` | 409 | Transition not permitted from current state |
| `charter_version_conflict` | 409 | `If-Match` version is stale |
| `charter_validation_failed` | 422 | Field-level validation failure; `details.fields[]` |
| `charter_terms_not_accepted` | 422 | Required term version missing or outdated |
| `charter_conduct_not_acknowledged` | 422 | Required conduct version not acknowledged |
| `charter_timeline_invalid` | 422 | `endDate` before `startDate`, or milestone outside window |
| `charter_funding_invalid` | 422 | Negative budget, unsupported currency, or missing approver |
| `charter_publication_embargo_conflict` | 422 | Embargo date precedes timeline end |
| `idempotency_key_reuse` | 409 | Key reused with a different payload |
| `idempotency_in_progress` | 409 | Same key currently executing (client should retry) |
| `charter_forbidden` | 403 | Authenticated but not authorized for this action |
| `charter_dependency_unavailable` | 503 | Terms/conduct/idempotency dependency failed |

Errors are stable and actionable: `code` is machine-stable, `message` is safe for end users, `details` never contains private payloads.

---

## 3. Lifecycle states and transitions

```
                 ┌──────────┐
                 │  draft   │◄──────────────┐
                 └────┬─────┘               │
        submit        │                     │ request-changes
                      ▼                     │
                 ┌──────────┐          ┌────┴──────────────┐
                 │ submitted│─────────►│ changes_requested │
                 └────┬─────┘          └───────────────────┘
        approve       │
                      ▼
                 ┌──────────┐
                 │ approved │
                 └────┬─────┘
        activate      │
                      ▼
                 ┌──────────┐  amend   ┌──────────┐
                 │  active  │─────────►│ amending │
                 └────┬─────┘◄─────────└──────────┘
        suspend       │        re-approve
                      ▼
                 ┌──────────┐
                 │ suspended│
                 └────┬─────┘
        resume/close  │
                      ▼
                 ┌──────────┐
                 │  closed  │  (terminal)
                 └──────────┘

  draft | submitted | changes_requested ──withdraw──► withdrawn (terminal)
```

| From | Action | To | Actor | Notes |
| --- | --- | --- | --- | --- |
| `draft` | `submit` | `submitted` | Owner | Requires complete required sections, current terms, conduct ack |
| `submitted` | `approve` | `approved` | Approver (sponsor/governance) | Records decision + reason |
| `submitted` | `request-changes` | `changes_requested` | Approver | Reason required |
| `changes_requested` | `submit` | `submitted` | Owner | Re-validates terms/conduct versions |
| `approved` | `activate` | `active` | Owner or Approver | Emits `charter.activated` |
| `active` | `amend` | `amending` | Owner | Opens new revision; requires re-approval |
| `amending` | `approve` | `active` | Approver | New revision becomes current |
| `active` | `suspend` | `suspended` | Approver/Governance | Reason required |
| `suspended` | `resume` | `active` | Approver/Governance | Reason required |
| `active`/`suspended` | `close` | `closed` | Approver/Governance | Terminal; reason required |
| `draft`/`submitted`/`changes_requested` | `withdraw` | `withdrawn` | Owner | Terminal |

**Invalid or stale transitions** are rejected with `charter_invalid_transition` (or `charter_version_conflict` when the state moved concurrently). Transitions are evaluated inside a single transaction with a `SELECT … FOR UPDATE` on the charter row, so two concurrent `approve` calls cannot both succeed; the second observes the new state and fails with `charter_invalid_transition`.

**Term/conduct staleness:** `submit` and `approve` re-check that `terms.acceptedVersions[]` and `conduct.codeVersion` match the currently published versions. If a newer version was published after acceptance, the transition fails with `charter_terms_not_accepted` / `charter_conduct_not_acknowledged` and `details.requiredVersion`. This prevents approving a charter against superseded governance terms.

---

## 4. Authorization model

Authorization is **deny-by-default**. Every request resolves to a principal with `(tenantId, userId, roles[], scopes[])`; absence of an explicit allow is a deny.

### 4.1 Roles

| Role | Capabilities |
| --- | --- |
| `charter:owner` | Create, patch own charter, submit, withdraw, amend, activate |
| `charter:approver` | Approve, request-changes, suspend, resume, close |
| `charter:governance` | All approver capabilities + cross-project read |
| `charter:viewer` | Read redacted charter within tenant |
| `charter:auditor` | Read events/revisions within tenant (redacted) |

### 4.2 Rules

- **Tenant boundary:** enforced at the repository layer via a mandatory `tenantId` predicate on every query. Cross-tenant access returns `404`.
- **Ownership:** `charter:owner` actions require `charter.ownerId === principal.userId`; otherwise `403 charter_forbidden`.
- **Separation of duties:** the approver of a charter **must not** be its owner. Self-approval returns `403 charter_forbidden` with `details.reason = "self_approval_not_permitted"`.
- **Scope checks:** mutating endpoints require the corresponding scope (`charters:write`, `charters:approve`, `charters:admin`). Missing scope → `403`.
- **Field minimization:** responses are projected per role. `funding.*` and `data.*` are visible only to `owner`, `approver`, `governance`, and `auditor`; `viewer` receives a summary projection with those sections replaced by `{ "redacted": true }`.
- **No existence oracle:** unauthorized access to a resource in another tenant is indistinguishable from a missing resource.

---

## 5. Privacy boundaries and redaction

Charter content may include private proposal, research, identity, safety, and financial material. The following rules are enforced in code, not by convention:

1. **Never on public ledgers.** No charter field is written to any public chain or public ledger. Only an opaque `charterId` and a `contentHash` may be referenced externally.
2. **Never in logs.** Structured logs emit only `charterId`, `tenantId` (hashed), `actorId` (hashed), `action`, `fromState`, `toState`, `version`, `outcome`, and `errorCode`. Field values, free-text reasons, funding amounts, and personal data are **not** logged.
3. **Audit records carry no private payloads.** Audit events store `action`, `actorId`, `charterId`, `revision`, `fromState`, `toState`, `timestamp`, and a `diffHash` — never the diff itself. Reasons are stored in the charter's private store, not the audit log.
4. **Redaction helper.** All serializers pass through `redactCharter(charter, principal)`, which strips or masks sections per role and replaces `funding.budgetMinor` with a banded value for non-privileged roles.
5. **Error hygiene.** Validation errors report field paths and rule codes, not submitted values.
6. **Retention.** Charter revisions are retained per `data.retention`; closed charters are tombstoned after retention expiry, preserving audit hashes only.
7. **Export.** Any export endpoint requires `charter:governance` and produces a redacted artifact unless the caller holds `charters:export_private`.

---

## 6. Dependencies

| Dependency | Used for | Failure behavior |
| --- | --- | --- |
| **Terms module** | Resolving current published term versions; validating `terms.acceptedVersions[]` | `submit`/`approve` fail with `503 charter_dependency_unavailable`; reads still succeed using cached versions |
| **Conduct module** | Resolving current code-of-conduct version; validating acknowledgements | Same as terms |
| **Idempotency module** | Key storage, fingerprinting, replay, in-flight serialization | Mutating requests fail closed with `503`; no side effects occur |
| **Identity/principal resolver** | Tenant + role + scope resolution | All requests fail closed with `401`/`503` |
| **Notification/outbox** | Emitting `charter.*` events to downstream consumers | Charter write commits; outbox row persisted transactionally and retried by the background worker |

Dependencies are called with short timeouts (default 2s) and circuit breakers. Cached term/conduct versions are used for read paths only; **write paths always revalidate against the live source of truth** to prevent stale acceptance.

---

## 7. Background processing

- **Outbox dispatcher** drains `charter_outbox` rows and publishes `charter.created`, `charter.submitted`, `charter.approved`, `charter.activated`, `charter.amended`, `charter.suspended`, `charter.resumed`, `charter.closed`, `charter.withdrawn`. Delivery is at-least-once; consumers must dedupe on `eventId`.
- **Idempotency reaper** purges expired keys (24h TTL) in bounded batches.
- **Retention job** tombstones closed charters past retention and emits `charter.tombstoned`.
- All workers are idempotent and safe to run concurrently across replicas (row-level `SKIP LOCKED` claiming).

---

## 8. Observability

### 8.1 Metrics

| Metric | Type | Labels |
| --- | --- | --- |
| `charter_transitions_total` | counter | `from_state`, `to_state`, `outcome` |
| `charter_transition_conflicts_total` | counter | `reason` (`version_conflict`, `invalid_transition`) |
| `charter_idempotency_replays_total` | counter | `route`, `outcome` (`replay`, `reuse_conflict`, `in_progress`) |
| `charter_validation_failures_total` | counter | `rule` |
| `charter_dependency_errors_total` | counter | `dependency`, `code` |
| `charter_outbox_lag_seconds` | gauge | — |
| `charter_request_duration_seconds` | histogram | `route`, `method`, `status` |

### 8.2 Logs and traces

- Structured JSON logs with the redaction allow-list from §5.2.
- Trace spans: `charter.create`, `charter.transition`, `charter.validate`, `charter.authorize`, `charter.idempotency`, `charter.outbox.publish`. Span attributes include `charterId`, `tenantHash`, `fromState`, `toState`, `version` — never field values.
- Alerts: outbox lag > 60s; dependency error rate > 5% over 5m; transition conflict spike (> 3× baseline) indicating client retry storms.

---

## 9. Rollout plan

1. **Schema migration** (additive): create `project_charters`, `charter_revisions`, `charter_events`, `charter_outbox`, `charter_idempotency` tables and indexes. No destructive changes; safe to run ahead of deploy.
2. **Feature flag** `capstone.charters.enabled` (default **off**). When off, all `/v1/project-charters` routes return `404` and no background workers run.
3. **Shadow validation:** enable validation and authorization in log-only mode for internal tenants to confirm no false denials.
4. **Canary:** enable for one internal tenant; monitor §8 metrics for 24h.
5. **Ramp:** enable per-tenant via allow-list, then globally.
6. **Downstream enablement:** only after charters are active may team-formation, milestone, funding, and publication modules enforce charter gating.

Rollback is flag-driven and does not require a deploy.

---

## 10. Rollback plan

- **Immediate:** set `capstone.charters.enabled=false`. Routes return `404`; workers stop claiming. Existing data is untouched.
- **Data safety:** migrations are additive, so rolling back the application binary leaves the schema intact and forward-compatible.
- **Partial rollback of a bad transition:** because every transition writes an immutable `charter_revisions` snapshot and an audit event, governance can issue a corrective transition (`suspend` → `close`, or `amend`) rather than mutating history. Direct row edits are prohibited.
- **Outbox:** if a bad event was published, consumers dedupe on `eventId`; a compensating `charter.corrected` event is emitted rather than deleting the original.
- **Idempotency records** are safe to retain across rollback; they expire on TTL.

---

## 11. Cross-repository CAPSTONE-049 coordination

CAPSTONE-049 spans multiple repositories. This backend module is the **source of truth** for charter state; other repositories must treat charter state as read-only input.

| Repository | CAPSTONE-049 responsibility | Contract with this repo |
| --- | --- | --- |
| `chainVerse-backend` (this repo) | Charter persistence, lifecycle, authorization, idempotency, outbox events | Emits `charter.*` events; exposes `/v1/project-charters` |
| Frontend / web client | Charter authoring UI, approval workflow, redacted views | Consumes `/v1/project-charters`; must send `Idempotency-Key` and `If-Match`; must render redacted sections |
| Contracts / on-chain | Optional opaque anchor of `charterId` + `contentHash` only | **No private charter content on-chain**; anchor is non-authoritative |
| Indexer / analytics | Consumes `charter.*` events for dashboards | Dedupe on `eventId`; no private fields in events |
| Shared governance docs | Term/conduct version registry | This repo validates against published versions; version bumps require coordinated rollout |

**Coordination requirements:**

- Event schema changes are versioned (`schemaVersion`) and announced before deploy; consumers must tolerate unknown fields.
- Term/conduct version bumps must be published **before** charters are submitted against them; a bump invalidates in-flight `submitted` charters, which must be re-submitted.
- The `charterId` format and `contentHash` algorithm are shared contracts; changes require cross-repo sign-off.
- Privacy boundary is identical across repos: no private proposal, research, identity, safety, or financial content in public ledgers, public events, or logs.

---

## 12. Testing coverage

| Layer | Coverage |
| --- | --- |
| Unit | Validation rules (timeline, funding, embargo), transition table, redaction projections, error codes |
| Integration | Full lifecycle happy path, invalid transitions, stale `If-Match`, term/conduct staleness, outbox emission, retention tombstone |
| Authorization | Deny-by-default, cross-tenant `404`, self-approval denial, scope enforcement, role-based field redaction |
| Concurrency | Parallel `approve` (single winner), parallel `PATCH` on same/disjoint sections, idempotent replay under race |
| Idempotency | Replay returns original response; key reuse with different payload → `409`; in-flight → `409 idempotency_in_progress` |
| Dependency failure | Terms/conduct/idempotency unavailable → `503`, no side effects; outbox retry after notification failure |

---

## 13. Operational runbook (quick reference)

- **Charter stuck in `submitted`:** check approver assignment and separation-of-duties; verify term/conduct versions are current.
- **Repeated `charter_version_conflict`:** client is not refreshing `version`; confirm `If-Match` handling.
- **`503 charter_dependency_unavailable`:** check terms/conduct/idempotency health and circuit-breaker state.
- **Outbox lag alert:** inspect worker replicas and `charter_outbox` claim contention.
- **Suspected privacy leak:** disable flag, audit §5 allow-list in logging config, rotate any affected logs; audit events contain hashes only and require no purge.