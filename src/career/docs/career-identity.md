# Career Identity (CAREER-011..014)

This module adds backend foundations for Career Launchpad identity primitives.

## Scope delivered

- `CAREER-011` Candidate career profiles (`/career/profiles`, type `candidate`)
- `CAREER-012` Alumni career profiles (`/career/profiles`, type `alumni`)
- `CAREER-013` Recruiter/hiring-manager profiles (`/career/profiles`, type `recruiter`, org-scoped)
- `CAREER-014` Skills taxonomy (`/career/skills`)

## API surface

### Career profiles
- `POST /career/profiles` - create profile (auth required). Recruiter profiles require `organizationId` and caller must be org owner/admin (or platform admin).
- `GET /career/profiles/me` - list own profiles.
- `GET /career/profiles/:id` - read profile. Owner/admin get full record; non-owners only for active public recruiter/alumni-directory profiles (or same-org member) with privacy redaction applied.
- `PATCH /career/profiles/:id` - update own profile (optimistic concurrency via `version`).
- `POST /career/profiles/:id/status` - transition status with reason (`draft->active|archived`, `active->suspended|archived`, `suspended->active|archived`).

### Skills taxonomy
- `GET /career/skills` - public list/search (`q`, `status`, `parentSkillId`).
- `GET /career/skills/:id` - public skill detail.
- `POST /career/skills` - admin create (validated, unique `stableId`/`slug`).
- `PATCH /career/skills/:id` - admin update (versioned, `stableId` immutable).
- `POST /career/skills/:id/deprecate` - admin deprecate with reason and optional replacement.

## Lifecycle / audit / concurrency

- Profile status transitions are validated; invalid transitions return `400`.
- Profile and skill mutations record actor, reason (where applicable), timestamp, and version in audit log via `AuditService`.
- Updates use optimistic concurrency (`version` match) and return `409` on stale writes.
- Profile create is protected against duplicates by uniqueness scope (`userId + profileType + organizationId`).

## Privacy / security boundaries

- Deny-by-default: profile read/mutate requires auth; only owner/admin or explicitly public-safe views are allowed.
- Recruiter profile creation is tenant-bound (org owner/admin membership required).
- Non-owner reads redact fields based on `privacyControls` and never expose governance/audit internals.
- No resumes, identity evidence documents, interview notes, accommodation data, or private financial docs are stored by this module.
- Audit snapshots store only non-sensitive profile/taxonomy metadata (no raw document payloads).

## Dependencies / rollout notes

- Depends on existing auth guards, audit module, organization membership model.
- Mongo indexes are declared in schemas; deploy with normal Mongoose index sync/migration process.
- Rollback: disable `CareerModule` import and revert routes; existing collections remain backward-safe (additive).
- Frontend contract: see `src/career/docs/career-identity.openapi-notes.md` for stable response/error shapes.
