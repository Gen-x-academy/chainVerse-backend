# Career Workspace, Role Switching & Export (CAREER-019..022)

## Scope
- `CAREER-019` Role switching context (candidate/alumni/coach/recruiter/interviewer) with explicit active context.
- `CAREER-020` Portable career profile export (JSON payload + SHA-256 checksum, selected sections).
- `CAREER-021` Employer workspace onboarding (step-based state).
- `CAREER-022` Employer team membership invites (invite/accept/revoke/expiry, org-scoped).

## APIs
- `POST /career/workspaces` create workspace (org owner/admin)
- `GET /career/workspaces/:organizationId` get workspace (org member)
- `POST /career/workspaces/:organizationId/onboarding` update onboarding step (org owner/admin)
- `POST /career/workspaces/:organizationId/team/invites` invite member (org owner/admin)
- `GET /career/workspaces/:organizationId/team/invites` list invites (org owner/admin)
- `POST /career/workspaces/:organizationId/team/invites/:inviteId/revoke` revoke invite (org owner/admin)
- `POST /career/team/invites/accept` accept invite (authenticated invitee)
- `GET /career/role-context/me` get role context
- `POST /career/role-context/switch` switch active role (org membership required for recruiter/interviewer contexts)
- `POST /career/profile/export` export own profile data

## Security/privacy
- Deny-by-default JWT auth on all endpoints.
- Org owner/admin checks for workspace/invite management; org membership required for workspace reads and recruiter/interviewer context switching.
- Invite acceptance binds to authenticated user (and email match when present).
- Export contains only user-selected career profile sections and integrity metadata; no private identity/financial/accommodation documents.

## Lifecycle/concurrency
- Invite lifecycle: pending -> accepted/revoked/expired; version-checked updates prevent double-accept/revoke races.
- Workspace onboarding and role context use versioned updates and audit records.

## Rollout
- Additive collections: `career_workspaces`, `career_role_contexts`, `career_team_invites`, `career_profile_exports`.
- Export reads `career_profiles` collection if present; returns empty profile set safely when unavailable.
