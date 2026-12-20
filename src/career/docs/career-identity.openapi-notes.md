# Career Identity API notes (OpenAPI)

## Stable contracts

- All IDs are Mongo ObjectIds in path params (`ParseObjectIdPipe` -> 400 on invalid).
- Authenticated endpoints require bearer auth and return standard Nest error shape with stable domain/business messages.
- Mutating endpoints return the persisted resource.

## Error behavior

- `400 Bad Request`: validation failure, invalid transition, immutable field change, invalid parent/deprecation args.
- `401 Unauthorized`: missing/invalid auth on protected endpoints.
- `403 Forbidden`: caller lacks ownership or org role/tenant access.
- `404 Not Found`: profile/skill missing.
- `409 Conflict`: duplicate create (same scope/slug/stableId) or stale version (concurrent update/status change).

## Privacy projection (profile reads)

When caller is not owner/admin, response is redacted by `privacyControls`:
- `showLocation=false` => `locationPolicy` omitted
- `showExperience=false` => `experience=[]`
- `showEducation=false` => `education=[]`
- `showSkills=false` => `skills=[]`
- `showPortfolio=false` => `portfolioLinks=[]`
- `showAvailability=false` => `availability` omitted

`delegatedToUserIds`, `lastStatusReason`, `lastStatusChangedBy` are never exposed to non-owners.
