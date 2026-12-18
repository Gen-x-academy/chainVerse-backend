# Mentorship Audit Log (MENTOR-111)

Mentorship security-relevant reads and writes use an append-only,
tenant-scoped audit trail.

## Delivery

- Implementation: `src/mentorship/shared/audit/`
- Collection: `mentorship_audit_events`
- API: `GET /mentorship/audit`
- Tenant route: `GET /mentorship/audit/:tenantId`

Both read routes require an admin or moderator role.

## Recorded fields

Every entry contains:

- `tenantId`
- `actorId` and `actorRole`
- `targetType` and `targetId`
- `action`
- `outcome` (`success`, `failure`, or `denied`)
- `correlationId` (request ID, or a generated ID)
- `timestamp` and `recordedAt`
- Redacted metadata

Audit reads themselves are recorded. The write methods redact sensitive
metadata and store no applicant answers, private notes or conflict reasons.

## Tamper evidence

Each entry contains an HMAC-SHA256 `integrityHash` and a `previousHash`
linking it to the latest entry for the tenant. `GENESIS` is used for the first
entry. `verify()` detects modification, while the hash chain makes
deletion or reordering detectable during chain verification.

Model middleware rejects update, delete, replace and bulk-write operations.
The dedicated audit key is `AUDIT_HMAC_SECRET`; deployments without it fall
back to `JWT_SECRET`, and should configure a dedicated key before production.

## Tenant isolation

Audit queries always include `tenantId`. When the authenticated context has a
tenant, it must match an explicit tenant route parameter or the query is denied.
