# Career Employer Controls (CAREER-023..026)

## Scope
- `CAREER-023` Employer public profiles (`GET /career/employers/public`, `GET /career/employers/public/:id`)
- `CAREER-024` Employer hiring policies (versioned per organization)
- `CAREER-025` Employer verification badges (admin-managed, explainable status/issuer/expiry)
- `CAREER-026` Employer blocking/suspension controls

## APIs
- `POST /career/employers` create employer profile (org owner/admin). Unique per organization.
- `GET /career/employers/:id` read full profile (org owner/admin).
- `PATCH /career/employers/:id` update profile (org owner/admin, versioned).
- `POST /career/employers/:id/status` lifecycle transition with reason. Suspend/block requires platform admin; org admin can activate/archive where transition allows.
- `POST /career/employers/:id/badges` upsert verification badge (platform admin only). Stores evidence reference only (no raw docs).
- `POST /career/employers/:organizationId/policies` create new policy version (org owner/admin).
- `GET /career/employers/:organizationId/policies/current` read current policy.
- `GET /career/employers/:organizationId/policies` list policy versions (org owner/admin).

## Security / privacy
- Deny-by-default: mutations require JWT; org-scoped checks via `organization_members` owner/admin role.
- Platform-admin-only for suspension/block and badge adjudication.
- Public profile responses exclude suspension internals and badge evidence refs.
- No raw identity/payment documents stored; only reference IDs/notes.

## Lifecycle / concurrency
- Status transitions validated (`draft/active/suspended/blocked/archived`) with actor/reason/time/version audited.
- Optimistic concurrency via `version` on profile updates/status/badge changes.
- Policy updates are append-versioned; previous current policy is marked non-current.

## Rollout / rollback
- Additive collections: `career_employer_profiles`, `career_employer_policies`.
- Rollback by removing module import; data remains additive.
