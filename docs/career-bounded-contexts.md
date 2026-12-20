# Career Launchpad Bounded Contexts (CAREER-001)

This document defines the canonical domain boundary for the Career
Launchpad and Talent Marketplace. The implementation contract is available
in `src/career/bounded-contexts/career-bounded-contexts.ts`.

This issue defines contexts, entities, identifiers, ownership, lifecycles
and invariants only. The role and permission matrix is CAREER-002 and is
intentionally not defined here; this module references actors by id and
enforces tenant scope, nothing more.

## Context split

| Bounded context | Owns                          | References by typed id           |
| --------------- | ----------------------------- | -------------------------------- |
| `candidate`     | Candidate                     | Credential                       |
| `employer`      | Employer, Opportunity         | —                                |
| `hiring`        | Application, Offer, Placement | Candidate, Employer, Opportunity |
| `credential`    | Credential                    | Candidate                        |

Every canonical entity is owned by exactly one context. Contexts do not
share database aggregates or mutable lifecycle state, and a context never
embeds or mutates a foreign aggregate: cross-context references are typed
ids (`candidate:<uuid>`, `opportunity:<uuid>`, …) plus the tenant id.

Existing modules map onto these contexts as follows: `src/career`
(candidate profiles, skills), `src/career-employer` (employer profiles),
`src/career-verification` (credentials/visibility) and
`src/career-workspace` (workspace roles, which feed CAREER-002).

## Canonical identifiers

Every aggregate is tenant-scoped (`tenantId`, stored as `organizationId`
on existing career collections) and uses a stable, opaque, prefixed id:
`CandidateId`, `EmployerId`, `OpportunityId`, `ApplicationId`, `OfferId`,
`CredentialId`, `PlacementId`, plus `TenantId` and `UserId`. IDs are
immutable, never reused, and never substituted with email, name or title.

## Ownership and invariants

### Candidate (`candidate`)

One candidate aggregate per user per tenant. Lifecycle:
`draft -> active -> suspended -> active`, with `archived` terminal.
Only an `active` candidate can hold a live application.

### Employer (`employer`)

One employer aggregate per organization. Lifecycle:
`draft -> active -> suspended/blocked -> archived`; a `blocked` employer
can only be archived, never silently reactivated.

### Opportunity (`employer`)

Belongs to exactly one employer. Lifecycle:
`draft -> published -> paused/closed/filled -> archived`. Applications
can only be submitted while the opportunity is `published`.

### Application (`hiring`)

Belongs to exactly one candidate, opportunity and employer, and all three
must share the application's tenant. Lifecycle:
`draft -> submitted -> screening -> interview -> offer_extended -> hired`,
with `rejected`, `withdrawn` and `expired` as terminal exits from every
live state. At most one live application may exist per
candidate/opportunity pair; re-applying after rejection, withdrawal or
expiry is allowed. Application answers are referenced by opaque
`answersRef` only and never stored on this aggregate.

### Offer (`hiring`)

Belongs to exactly one application and inherits its candidate, employer
and opportunity. Lifecycle:
`draft -> extended -> accepted/declined/expired/rescinded`. An offer can
only be `extended` or `accepted` while its application is
`offer_extended` or `hired`. Offer terms are private: `termsRef` only.

### Credential (`credential`)

Belongs to exactly one candidate and one issuer. Lifecycle:
`pending -> verified/rejected`, `verified -> expired/suspended/revoked`,
with re-verification returning through `pending`. `revoked` is terminal.
Evidence is an opaque `evidenceRef`; inline document payloads are
rejected. Expiry, when present, must be after issue.

### Placement (`hiring`)

Created from exactly one accepted offer and its application. Lifecycle:
`proposed -> confirmed -> active -> completed/ended_early`, with
`cancelled` before activation. A non-cancelled placement requires an
`accepted` offer, and `endsAt` must not precede `startsAt`.

## Lifecycle, concurrency and idempotency rules

All lifecycle mutations go through the transition maps in the domain
module (`applyCareerTransition`). Unknown or illegal transitions throw
`CAREER_BOUNDARY_INVALID_TRANSITION`. Every transition records actor,
reason, time and the resulting version; actor and reason are mandatory.
Writers must present the current `version` as `expectedVersion` — a stale
writer gets `CAREER_BOUNDARY_STALE_VERSION`, so concurrent requests
cannot both advance the same entity or duplicate applications, decisions,
credentials, callbacks or notifications. A retry carrying the same
idempotency key and target state is a no-op (no version bump, no
duplicate side effect); reusing the key for a different target, or
replaying it against a snapshot that never reached the recorded state,
throws `CAREER_BOUNDARY_IDEMPOTENCY_CONFLICT`. Transition timestamps
must be valid dates (`CAREER_BOUNDARY_INVALID_TIMESTAMP`) and versions
positive integers. The registries and transition maps are frozen at
runtime, so no consumer can mutate a terminal state open. Missing
referenced aggregates throw `CAREER_BOUNDARY_MISSING_REFERENCE` instead of leaking a runtime
type error, so dependency failures surface as stable, actionable codes.

Persistence guidance: enforce the same rules in storage with a unique
partial index on live applications (`tenantId + candidateId +
opportunityId` where status is live) and version-checked updates
(`findOneAndUpdate({ _id, version }, …)`), treating a no-match as the
stale-version error above.

## Tenant boundary and authorization

Every operation verifies the tenant of every aggregate it reads or
changes (`assertTenantBoundary`). Access is deny-by-default:
`assertTenantAccess` rejects actors with no tenant or a different tenant
before any role check. Which roles may perform which action inside a
tenant is the CAREER-002 permission matrix and is deliberately out of
scope here.

## Privacy boundaries

- Protected attributes (race, ethnicity, gender, religion, disability,
  health, age/date of birth, marital/family status, pregnancy, sexual
  orientation, political opinion, national origin, citizenship status,
  genetic information) must never enter ranking or screening inputs.
  `assertNoProtectedAttributes` rejects them at any nesting level,
  under any casing/separator/compound spelling (`candidateRace`,
  `date_of_birth`), and inside `Map`/`Set`/symbol-keyed structures.
- Resumes, application answers, identity evidence, accommodations,
  interview notes, salary expectations, offer terms and private financial
  documents never enter logs or public events. Integration events carry
  ids, tenant, status and version only; `assertPublicEventSafe` enforces
  this at the boundary, including reference keys (`answersRef`,
  `termsRef`, `evidenceRef`, `resumeUrl`) that would leak a fetchable
  handle to a private payload. Such payloads stay in their owning services,
  referenced by opaque id, and never go on public ledgers.
- Accessibility: consumers must surface the stable `CAREER_BOUNDARY_*`
  error codes as text (not colour or icon alone) so assistive technology
  can announce why an action was rejected.

## Integration boundaries

Contexts communicate only through the events declared in
`CAREER_BOUNDED_CONTEXTS` (`career.<entity>.status_changed`), each
carrying entity id, tenant id, status and version. Consumers must treat
events as at-least-once: deduplicate on entity id + version, and ignore
versions older than the one already applied.

## Migration guidance

This contract is additive. Existing collections keep their shape:
`organizationId` is the tenant id, existing `version` fields seed the
optimistic-concurrency version (default `1` where absent), and existing
status values for candidate/employer profiles already match the
lifecycles above. New hiring/credential collections should store the
prefixed canonical id alongside the Mongo `_id` during rollout, backfill
`lastTransition` as absent (not fabricated), and add the live-application
unique partial index before enabling application submission.

## Rollout and rollback

Rollout: land the domain contract, then have each owning module adopt the
transition maps and validators behind its existing routes; no route or
response shape changes are required by this issue. Rollback: the module
is pure domain code with no schema or route changes, so reverting it (or
stopping adoption) leaves existing collections and APIs untouched.

## Corresponding CAREER-001 work in other repositories

- Frontend: `Gen-x-academy/chainVerse-frontend` #1611
  "[Frontend Career][CAREER-001] Define career launchpad bounded
  contexts" (closed) — the frontend consumes the context names, typed
  ids, lifecycle states and `CAREER_BOUNDARY_*` error codes defined here.
- On-chain: no CAREER-001 counterpart was found; nothing in this
  contract may be written to a public ledger beyond opaque ids and
  status hashes if one is added later.
