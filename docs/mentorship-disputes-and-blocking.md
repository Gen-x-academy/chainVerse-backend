# Mentorship Disputes, Remedies, and Blocking

This change covers MENTOR-089, MENTOR-090, MENTOR-091, and MENTOR-1393 (DTO validation).

## Dispute cases (MENTOR-089)

- `POST /mentorship/disputes` opens a structured dispute case for an engagement (`SESSION`, `DELIVERABLE`, `REFUND`, `SETTLEMENT`) with claim, evidence references, response deadline, and held value.
- Opening is idempotent via `idempotencyKey` to prevent duplicate effects on retries.
- Only the respondent can submit a response; late responses after the deadline are rejected with a stable error.
- Case access is deny-by-default (JWT + roles). Admin/moderator can inspect cases; participants interact through scoped endpoints.

## Remedies (MENTOR-090)

- `PATCH /mentorship/disputes/:id/resolve` records a reasoned remedy (`DISMISS`, `REFUND`, `PARTIAL_REFUND`, `RELEASE`, `CREDIT`, `REMATCH`, `WARNING`, `ESCALATION`).
- Remedy amount is validated against held value and cannot exceed it.
- Resolution is idempotent: resolving an already resolved case returns the existing outcome without duplicating effects.
- Financial/remedy execution is auditable in the dispute record; downstream ledger/payment execution should use the recorded remedy as the source of truth.

## Blocking (MENTOR-091)

Bidirectional participant blocking is implemented in the existing mentorship blocking module (`src/mentorship/blocking/*`):

- Blocks are bidirectional and idempotent (unique blocker/blocked pair).
- `assertNotBlocked` / `filterBlockedIds` prevent blocked pairs from matching/discovery without leaking block direction or reason.
- Block/unblock endpoints are deny-by-default and scoped to the acting user.
- Privacy: blocked-party responses do not reveal who created the block.

## Privacy and rollout

- Evidence is stored as references/notes, not raw private message content.
- Dispute records contain reasoned outcomes; sensitive rationale should be restricted to moderator/admin roles.
- Rollout: wire dispute resolution events to payment/ledger/rematch handlers and add alerting for overdue cases and remedy execution failures.
