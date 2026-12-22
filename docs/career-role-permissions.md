# Career role and permission matrix (CAREER-002)

Least-privilege authorization for the Career Launchpad / Talent
Marketplace. The executable source of truth is
`src/career/access/career-access.ts` (matrix version 2); route-level
enforcement is `CareerPermissionGuard` +
`@RequireCareerPermission(...)` in
`src/career/access/career-permission.guard.ts`.

Every grant carries a scope: **own** (resources the actor owns),
**assigned** (explicit caseload / interview panel), **tenant** (the
actor's organization only), **platform** (the named function only), or
**public** (published, public-safe resources). Absence from the table
means denied — including for administrators.

| Permission                                    | Student | Alumni         | Career coach | Recruiter | Hiring manager | Interviewer | Employer | Moderator | Finance staff | Administrator |
| --------------------------------------------- | ------- | -------------- | ------------ | --------- | -------------- | ----------- | -------- | --------- | ------------- | ------------- |
| `profile:read`                                | own     | own            | assigned     | tenant    | tenant         | assigned    | —        | platform  | —             | platform      |
| `profile:update` / `profile:publish`          | own     | own            | —            | —         | —              | —           | —        | —         | —             | —             |
| `application:create` / `application:withdraw` | own     | own            | —            | —         | —              | —           | —        | —         | —             | —             |
| `reference:request`                         | own     | own            | —            | —         | —              | —           | —        | —         | —             | —             |
| `application:read`                            | own     | own            | assigned     | tenant    | tenant         | assigned    | tenant   | platform  | —             | —             |
| `application:review`                          | —       | —              | —            | tenant    | tenant         | —           | —        | —         | —             | —             |
| `application:decide`                          | —       | —              | —            | —         | tenant         | —           | —        | —         | —             | —             |
| `job:create`                                  | —       | —              | —            | tenant    | —              | —           | tenant   | —         | —             | —             |
| `job:read`                                    | public  | public         | public       | public    | public         | public      | public   | public    | —             | public        |
| `job:update`                                  | —       | —              | —            | tenant    | tenant         | —           | tenant   | —         | —             | —             |
| `job:publish` / `job:archive`                 | —       | —              | —            | —         | tenant         | —           | tenant   | —         | —             | —             |
| `candidate:search` / `candidate:rank`         | —       | —              | —            | tenant    | tenant         | —           | —        | —         | —             | —             |
| `interview:schedule`                          | —       | —              | —            | tenant    | tenant         | —           | —        | —         | —             | —             |
| `interview:read`                              | own     | own            | assigned     | tenant    | tenant         | assigned    | —        | —         | —             | —             |
| `interview:score`                             | —       | —              | —            | —         | tenant         | assigned    | —        | —         | —             | —             |
| `offer:create`                                | —       | —              | —            | tenant    | tenant         | —           | —        | —         | —             | —             |
| `offer:approve`                               | —       | —              | —            | —         | tenant         | —           | —        | —         | —             | —             |
| `coaching:read`                               | own     | own + assigned | assigned     | —         | —              | —           | —        | —         | —             | —             |
| `coaching:write`                              | —       | assigned       | assigned     | —         | —              | —           | —        | —         | —             | —             |
| `employer:manage`                             | —       | —              | —            | —         | —              | —           | tenant   | —         | —             | —             |
| `employer:verify`                             | —       | —              | —            | —         | —              | —           | —        | —         | —             | platform      |
| `moderation:read` / `moderation:act`          | —       | —              | —            | —         | —              | —           | —        | platform  | —             | read          |
| `finance:read`                                | —       | —              | —            | —         | —              | —           | tenant   | —         | platform      | —             |
| `finance:approve` / `finance:release`         | —       | —              | —            | —         | —              | —           | —        | —         | platform      | —             |
| `taxonomy:manage`                             | —       | —              | —            | —         | —              | —           | —        | —         | —             | platform      |
| `role:assign`                                 | —       | —              | —            | —         | —              | —           | —        | —         | —             | platform      |
| `audit:read`                                  | —       | —              | —            | —         | —              | —           | —        | platform  | platform      | platform      |
| `report:read`                                 | own     | own            | assigned     | tenant    | tenant         | —           | tenant   | —         | platform      | platform      |

An administrator is **not** implicitly authorized to decide
applications, rank candidates, score interviews, approve offers, or
approve/release finance actions, and cannot edit a candidate's
profile. Finance staff get no candidate-profile access. Moderators
can read for a report but cannot decide, rank, or touch finance.

## Enforcement

- **Deny by default.** Unknown role, permission, actor, or missing
  required context returns a stable denial code
  (`CAREER_ROLE_INVALID`, `CAREER_PERMISSION_INVALID`,
  `CAREER_ACTOR_REQUIRED`, `CAREER_CONTEXT_REQUIRED`,
  `CAREER_PERMISSION_DENIED`). Routes without
  `@RequireCareerPermission(...)` metadata are denied by the guard.
- **Tenant isolation.** Tenant-scoped grants require the actor tenant
  and the resource tenant to match (`CAREER_TENANT_MISMATCH`). The
  guard proves a tenant boundary is present; services re-check
  against the loaded resource's tenant via `assertCareerPermission`.
- **Ownership / assignment.** `own` grants require
  `ownerId === actorId` (`CAREER_NOT_OWNER`); `assigned` grants
  require the actor in `assignedUserIds` (`CAREER_NOT_ASSIGNED`).
- **Separation of duties.** Nobody decides their own application,
  scores their own interview, approves their own offer, or
  approves/releases their own finance claim
  (`CAREER_SELF_ACTION_DENIED`), whatever other role they hold.
  `ownerId` is required context for those permissions: omitting it
  denies (`CAREER_CONTEXT_REQUIRED`) because self-action cannot be
  ruled out. The guard's tenant boundary likewise comes only from
  the authenticated principal's tenant claim — never from headers or
  route params, which are caller-controlled.
- **Stale writes.** Passing `expectedVersion` that differs from the
  resource version is rejected (`CAREER_STALE_VERSION`). Reload and
  re-authorize; never force-write. Combined with the existing
  idempotency module (`src/idempotency`), concurrent requests and
  retries cannot duplicate applications, decisions, or notifications:
  the first write wins the version, retries replay or conflict.
- **Authentication is separate.** The guard never authenticates.
  Existing JWT guards establish `request.user` (`sub`, `role`, and
  `careerRole` / `tenantId` when issued); `mapPlatformRoleToCareerRole`
  maps platform roles (`admin` → `administrator`, `moderator`,
  `student`) and returns `null` — deny — for tutor, librarian, and
  anything unknown.

```ts
@RequireCareerPermission('application:review')
@UseGuards(JwtAuthGuard, CareerPermissionGuard)
review() { /* ... */ }

// In the service, with the loaded resource:
assertCareerPermission({
  role: actor.careerRole,
  permission: 'application:decide',
  actorId: actor.userId,
  tenantId: actor.organizationId,
  resourceTenantId: application.organizationId,
  ownerId: application.candidateUserId,
  expectedVersion: dto.version,
  resourceVersion: application.version,
});
```

## Role-assignment lifecycle

`invited → active → suspended → active`, with `revoked` and `expired`
reachable from any non-terminal state and terminal thereafter
(`CAREER_INVALID_TRANSITION` otherwise, `CAREER_STALE_VERSION` on a
version mismatch). A revoked or expired assignment is never revived;
create a new assignment so actor, reason, time, and version history
(`buildCareerAuditMetadata`) stays append-only.

## Privacy boundaries

- Protected attributes (age, date of birth, gender, race, ethnicity,
  nationality, religion, disability, accommodations, health, marital
  status, pregnancy, sexual orientation, political affiliation,
  veteran status, genetic information) must never feed ranking or
  screening. Run inputs through `sanitizeCareerRankingInputs`; it
  strips them recursively, case-insensitively, and reports the removed
  key names (never values) for audit.
- Resumes, application answers, identity evidence, accommodations,
  interview notes, and private financial documents never enter logs,
  public events, or public ledgers. Run payloads through
  `redactCareerPrivatePayload` at those boundaries; audit metadata
  carries actor, role, permission, decision code, scope, reason, time,
  and matrix version only.
- Audit access (`audit:read`) does not grant access to the underlying
  private payload.
- Professional reference requests require an active personal candidate or
  alumni profile and explicit consent. Referee contact is encrypted and never
  returned through candidate APIs; active opportunity requests must match an
  active opportunity in the employer tenant. See
  `docs/career-references.md` for lifecycle and privacy contracts.

## Dependencies, migration, rollout

- **Dependencies:** existing JWT authentication and
  `AuthenticatedPrincipal` (`src/common/auth`), organization
  membership for tenant identity, `AuditService`
  (`src/common/audit`) for persisting audit metadata, and the
  idempotency module for retry safety. No new packages, env vars, or
  collections.
- **Migration guidance:** additive only. No schema migration is
  required for the matrix itself. When role assignments are persisted
  (follow-up), store `role`, `state`, `version`, `actorId`, `reason`,
  and timestamps per the lifecycle above, backfill `student` /
  `moderator` / `administrator` from platform roles, and default
  everyone else to no career role (denied) until assigned.
- **Rollout:** land the matrix and guard, then annotate career routes
  permission-by-permission; unannotated routes guarded by
  `CareerPermissionGuard` deny, so annotate before enabling the guard
  on a controller. Bump `CAREER_PERMISSION_MATRIX_VERSION` on any
  grant change and record it in audit metadata.
- **Rollback:** remove the guard from controllers and revert this
  module; no data migration to undo.
- **Accessibility:** denial codes are stable machine-readable strings
  so clients can render localized, screen-reader-friendly messages
  instead of parsing prose; this table is the human-readable mirror
  of the executable matrix and must change in the same PR.
- **Cross-repo CAREER-002:** frontend / contracts repositories should
  mirror role names, permission names, scopes, denial codes, and the
  matrix version verbatim, and treat the backend decision as final —
  hiding a button is not authorization.

## Tests

`src/career/access/career-access.spec.ts` covers the matrix shape,
least-privilege grants, administrator limits, platform-role mapping,
deny-by-default codes, own/assigned/tenant isolation, separation of
duties, stale-version rejection, lifecycle transitions,
protected-attribute stripping, private-payload redaction, audit
metadata, and guard behaviour, with deterministic fixtures (fixed
ids, tenants, versions, and clock).
