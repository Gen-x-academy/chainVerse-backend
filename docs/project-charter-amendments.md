# Project Charter Amendments — Operational Documentation

**Work item:** CAPSTONE-052 (Governance track) — _Amend active project charters_
**Repository:** `Gen-x-academy/chainVerse-backend`
**Status:** Implemented as an additive module (`src/project-charter-amendments/`), complementing the CAPSTONE-049 project-charters module. In-memory, tenant-keyed persistence following the `project-objectives` pattern; no migration.

> Private proposal, research, identity, safety, and financial content must never be written to public ledgers or logs. Amendment rationale, proposed section content, and decision reasons are private: audit records carry hashes and metadata only.

---

## 1. Purpose and scope

Once a charter is **active**, its content is not edited in place. Changes go through an **amendment**: a versioned proposal against the charter version currently in force, with

- an **impact preview** (changed sections, sensitive sections, whether members must re-accept terms, deterministic flags),
- **required approvals** (named charter owners/approvers; every one must approve; the proposer may never approve),
- an **effective date** (today or later; activation before it is rejected), and
- **immutable prior versions**: activation appends a frozen version snapshot and moves the head pointer; history is never mutated or deleted.

Out of scope: creating/approving the original charter (CAPSTONE-049), membership management beyond the registered charter roles, and downstream re-acceptance collection (the impact preview flags when it is required).

## 2. API endpoints

Base path: `/charter-amendments/tenants/{tenantId}`. All routes require JWT auth and a platform role (`admin`, `moderator`, `tutor`, `student`); authorization inside the service is deny-by-default and tenant-scoped. Cross-tenant or non-member access returns `404` (no existence oracle). OpenAPI annotations on the controller are the contract source.

| Method | Path                                    | Purpose                                                                                                        | Success |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------- |
| `POST` | `.../charters/{charterId}/register`     | Register active charter head (version in force + members); admin/moderator first, owner may refresh membership | `201`   |
| `POST` | `.../charters/{charterId}/amendments`   | Propose an amendment (owner/approver)                                                                          | `201`   |
| `GET`  | `.../charters/{charterId}/amendments`   | List amendments (field-minimised)                                                                              | `200`   |
| `GET`  | `.../charters/{charterId}/versions`     | List immutable version snapshots                                                                               | `200`   |
| `GET`  | `.../amendments/{amendmentId}`          | Get one amendment (visibility applies)                                                                         | `200`   |
| `POST` | `.../amendments/{amendmentId}/approve`  | Record a required approver's approval                                                                          | `201`   |
| `POST` | `.../amendments/{amendmentId}/reject`   | Reject as a required approver (terminal)                                                                       | `201`   |
| `POST` | `.../amendments/{amendmentId}/withdraw` | Withdraw an open amendment (proposer/owner)                                                                    | `201`   |
| `POST` | `.../amendments/{amendmentId}/activate` | Make an approved amendment effective on/after its effective date                                               | `201`   |
| `GET`  | `.../audit`                             | Audit metadata (admin/moderator)                                                                               | `200`   |

### 2.1 Idempotency and concurrency

Every mutation carries an `idempotencyKey` (8–128 chars, `[A-Za-z0-9._-]`), scoped to `(tenant, actor, action)`. Same key + same payload replays the original response; same key + different payload returns `409 BIZ_IDEMPOTENCY_KEY_REUSED`. Mutations are serialised per tenant, so concurrent approvals/activations cannot duplicate decisions, versions, or snapshots — exactly one activation wins. Decisions accept `expectedRevision`; a stale value returns `409 BIZ_CHARTER_AMENDMENT_STALE_REVISION`. A second open amendment over an already-covered section returns `409 BIZ_CHARTER_AMENDMENT_SECTION_CONFLICT`.

### 2.2 Stable error codes

| Code                                       | HTTP    | Meaning                                                  |
| ------------------------------------------ | ------- | -------------------------------------------------------- |
| `RES_CHARTER_AMENDMENT_NOT_FOUND`          | 404     | Unknown charter/amendment, wrong tenant, or non-member   |
| `AUTH_INSUFFICIENT_PERMISSIONS`            | 403     | Authenticated but not authorized for this action         |
| `BIZ_CHARTER_AMENDMENT_SELF_APPROVAL`      | 403/400 | Proposer listed as approver or deciding on own amendment |
| `BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION` | 409     | Transition not permitted from current status             |
| `BIZ_CHARTER_AMENDMENT_STALE_BASE`         | 409     | Proposed/activated against a superseded charter version  |
| `BIZ_CHARTER_AMENDMENT_STALE_REVISION`     | 409     | `expectedRevision` is stale                              |
| `BIZ_CHARTER_AMENDMENT_ALREADY_DECIDED`    | 409     | Approver already recorded a decision                     |
| `BIZ_CHARTER_AMENDMENT_SECTION_CONFLICT`   | 409     | Open amendment already covers a proposed section         |
| `BIZ_IDEMPOTENCY_KEY_REUSED`               | 409     | Key reused with a different payload                      |
| `VAL_CHARTER_AMENDMENT_EFFECTIVE_DATE`     | 400     | Effective date invalid or in the past                    |
| `BIZ_CHARTER_AMENDMENT_NOT_YET_EFFECTIVE`  | 422     | Activation attempted before the effective date           |
| `SYS_SERVICE_UNAVAILABLE`                  | 503     | Dependency failure; nothing recorded, safe to retry      |

## 3. Lifecycle

```
proposed ──all required approvals──► approved ──activate (on/after effective date)──► effective
   │  ▲                                  │
   │  └── partial approvals stay proposed│
   ├── any required approver rejects ──► rejected   (terminal)
   ├── proposer/owner withdraws ───────► withdrawn  (terminal, also from approved)
   └── another amendment takes effect ─► superseded (terminal, also from approved)
```

Invalid or stale transitions are rejected with the codes above; the response details carry `from`, `to`, and the allowed transitions. When an amendment takes effect, every other open amendment (based on the superseded version) is marked `superseded` in the same serialised step.

## 4. Authorization and privacy

- **Deny-by-default.** Propose: charter `owner`/`approver` or platform admin/moderator. Decide: must be a named required approver **and** a charter owner/approver (or platform admin), never the proposer. Activate: owner/approver or platform admin. Read: charter members and platform admins only.
- **Tenant boundary** is structural: the store is tenant-keyed, so a wrong-tenant lookup misses.
- **Field minimisation.** Viewers see section summaries and hashes only; reviewers additionally see non-sensitive content; sensitive sections (`funding`, `intellectual_property`, `data`, `conduct`) are visible only to owner/approver/proposer/platform admins. Rationale and decision reasons are never returned in views.
- **Audit** entries contain ids, action, outcome, and SHA-256 fingerprints only — no content, rationale, or reasons. Nothing is written to public ledgers or logs.

## 5. Dependencies, rollout, rollback

| Dependency                          | Failure behaviour                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| In-memory repository (tenant-keyed) | Mutation fails closed with `503 SYS_SERVICE_UNAVAILABLE`; the idempotency key is not recorded, so the client may retry safely |
| JWT auth / roles guard              | `401`/`403` before the service runs                                                                                           |

Rollout is additive: new module + two registration lines in `app.module.ts` + new error codes. No migration, no changes to existing charter data. Rollback is removing the module registration; amendment/snapshot records are self-contained and prior charter versions are untouched. A bad effective amendment is corrected by proposing a further amendment — snapshots are immutable and are never edited or deleted.

**Migration guidance:** when this moves to durable storage, persist heads, amendments, snapshots (append-only, unique `(tenantId, charterId, version)`), idempotency records, and audit entries with the same keys; the service contract (codes, lifecycle, minimisation) is the migration spec.

## 6. Cross-repository CAPSTONE-052 coordination

| Repository                       | CAPSTONE-052 state                                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `chainVerse-backend` (this repo) | Amendment lifecycle, approvals, effective dates, immutable snapshots, audit — source of truth                  |
| `chainVerse-frontend` (#1478)    | Closed; UI should consume this API, render the impact preview and pending approvers, and send idempotency keys |
| `chainVerse-onchain` (#1400)     | Closed; at most an opaque `charterId` + version `contentHash` anchor — **no private charter content on-chain** |

Privacy boundary is identical across repos: no private proposal, research, identity, safety, or financial content in public ledgers, public events, or logs.

## 7. Testing

`charter-amendments.service.spec.ts` covers the lifecycle, impact preview, invalid/stale transitions, authorization and tenant isolation, field minimisation, idempotent replay/conflict, parallel approvals/activation (single winner), dependency failure (503 + safe retry), and audit redaction. `charter-amendments.controller.spec.ts` covers HTTP auth, validation, and the propose → approve → activate → versions flow end to end.
