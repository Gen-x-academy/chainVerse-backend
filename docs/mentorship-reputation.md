# Mentorship Reputation, Review Signals, and Credentials

This module implements the backend slice for MENTOR-095, MENTOR-096, and MENTOR-097.

## Scope

- **Review signals (MENTOR-096):** Records privacy-limited, explainable suspicious-review signals (`RECIPROCAL`, `BURST`, `DUPLICATE`, `COERCED`, `ANOMALOUS`). Raw review content is never stored in signal records. Signals are resolved by authorized moderators with an auditable status transition (`OPEN` -> `CLEARED`/`CONFIRMED`). Recording is idempotent per mentor+review+signal type.
- **Reputation (MENTOR-095):** Calculates a versioned reputation snapshot (`mentor-reputation-v1`) from eligible verified review aggregates, completion counts, reliability rate, and substantiated policy outcomes. Protected attributes are excluded from inputs/output. Low-sample results (`< 3` eligible reviews) are marked `lowSample=true` and return a zero score to avoid misleading sparse data.
- **Credentials (MENTOR-097):** Issues mentorship completion credentials only when `completionRequirementsMet` is true. Issuance is idempotent via a deterministic issuance key (`engagementId:menteeId:program`). Credentials can be independently verified and revoked with an auditable reason.

## API

All endpoints are deny-by-default behind JWT + role guards.

- `POST /mentorship/reputation/signals` (ADMIN, MODERATOR)
- `PATCH /mentorship/reputation/signals/:id/resolve` (ADMIN, MODERATOR)
- `GET /mentorship/reputation/signals/:mentorId` (ADMIN, MODERATOR)
- `POST /mentorship/reputation/calculate` (ADMIN, MODERATOR)
- `GET /mentorship/reputation/:mentorId` (ADMIN, MODERATOR, STUDENT)
- `POST /mentorship/reputation/credentials` (ADMIN, MODERATOR)
- `GET /mentorship/reputation/credentials/:id/verify` (ADMIN, MODERATOR, STUDENT)
- `PATCH /mentorship/reputation/credentials/:id/revoke` (ADMIN, MODERATOR)

## Privacy and safety

- No raw review/message content is persisted in signal or reputation records.
- Signal explanations must be policy-level and privacy-limited.
- Credential verification returns only credential outcome metadata, not private performance data.

## Dependencies / rollout

- Depends on existing auth/roles guards and mentorship engagement identifiers supplied by upstream flows.
- Reputation inputs are provided by trusted moderation/analytics callers; production rollout should connect these inputs to verified review and completion records.
- Monitor signal volume, duplicate-idempotency hits, credential issuance/revocation counts, and reputation recalculation latency.
