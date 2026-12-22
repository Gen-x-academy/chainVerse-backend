# CAREER-135 — Referral Reward Settlement

## Overview

This module implements the backend for CAREER-135: settle verified referral
rewards.  It lives in `src/career-referral` and belongs to the `hiring`
bounded context defined in CAREER-001.

## Lifecycle states

```
  reserved ──conditions_met──▶ releasing ──settled──▶ settled  (terminal)
     │                              │
     │  ◀──dispute_opened──────────┤  (settlement frozen)
     │  ◀──dispute_resolved────────┘
     │
     └──refunded  (placement cancelled or referral voided)  (terminal)
     └──expired   (retention window elapsed without conditions met)  (terminal)
```

| Status | Description |
|--------|-------------|
| `reserved` | Funds ring-fenced.  Conditions not yet satisfied. |
| `disputed` | Challenge window open or fraud suspected.  Settlement frozen. |
| `releasing` | Payout in progress.  Intermediate; advances to `settled` or back to `reserved` on failure. |
| `settled` | Payout complete.  Terminal. |
| `refunded` | Returned to payer (placement cancelled / referral voided).  Terminal. |
| `expired` | Retention window elapsed without conditions.  Terminal. |

## Settlement invariants

- **Solvent**: `grossAmount ≤ policy.maxRewardAmount`; computed once at reservation and never changed.
- **Exactly-once**: idempotency key is unique-indexed per tenant.  A retry with the same key and same target is a no-op; reusing the key for a different target throws `BIZ_CAREER_REFERRAL_REWARD_IDEMPOTENCY_CONFLICT`.
- **Deterministic rounding**: fee = `grossAmount × feeRate`, rounded via policy `roundingMode` (FLOOR / HALF_UP / HALF_EVEN) using BigInt integer arithmetic.  `netAmount = grossAmount − feeAmount ≥ 0`.
- **Capped by funded value**: `grossAmount` is validated against `policy.maxRewardAmount` at reservation.
- **Frozen during dispute**: `release`, `refund`, and `confirmPlacement` throw `BIZ_CAREER_REFERRAL_REWARD_FROZEN` while status is `disputed`.
- **Replay-safe**: all status transitions are compare-and-set on `(tenantId, _id, status)`.

## Authorization

Deny-by-default.  Roles map from CAREER-002 (`src/career/access/career-access.ts`).

| Action | Required permission | Separation of duties |
|--------|--------------------|-----------------------|
| Upsert programme | `finance:approve` | Tenant-scoped |
| Reserve reward | `finance:approve` | Tenant-scoped |
| Confirm placement | `finance:approve` | Cannot be the referee (`ownerId ≠ actorId`) |
| Record conditions met | `finance:approve` | Cannot be the referee |
| Release (settle) | `finance:release` | Cannot be the reservation creator |
| Open dispute | `moderation:act` | Tenant-scoped |
| Resolve dispute | `moderation:act` | Tenant-scoped |
| Refund | `finance:release` | Cannot be the reservation creator |
| Read | `finance:read` | Tenant-scoped |

Administrators cannot approve or release finance actions (consistent with CAREER-002).

## Privacy boundaries

The following fields are **never** emitted in public events, audit logs, or API responses:

- `payerRef` — payer account reference
- `recipientPayoutRef` — referee payout address
- `assetIssuer` — asset issuer address
- `settlement.transactionRef` — payment-system transaction reference
- `activeDispute.openedBy`, `activeDispute.resolvedBy` — dispute actor identities
- `activeDispute.evidenceRef` — opaque reference to dispute evidence

Integration events (`career.referral_reward.*`) carry only: `rewardId`, `tenantId`, `employerId`, `referralId`, `status`, `version`.

Candidate contact details, identity evidence, and referee personal information are never stored in this module.

## API surface

Base path: `POST /organizations/:organizationId/employers/:employerId/referral-rewards`

| Method | Path | Description |
|--------|------|-------------|
| `PUT` | `.../programme` | Upsert reward programme |
| `GET` | `.../programme` | Get active programme |
| `GET` | `...` | List rewards |
| `POST` | `...` | Reserve a reward |
| `GET` | `.../:rewardId` | Get a reward |
| `POST` | `.../:rewardId/confirm-placement` | Confirm placement (starts retention clock) |
| `POST` | `.../:rewardId/conditions-met` | Record that conditions are met |
| `POST` | `.../:rewardId/release` | Settle the reward |
| `POST` | `.../:rewardId/dispute` | Open a dispute (freezes settlement) |
| `POST` | `.../:rewardId/dispute/resolve` | Resolve a dispute |
| `POST` | `.../:rewardId/refund` | Refund to payer |

## Background jobs

`ReferralRewardExpiryJob` runs every hour.  It advances `reserved` rewards whose `expiresAt` has passed to `expired` using compare-and-set, so a concurrent settlement wins the race rather than creating a double-state.

## Stable error codes

| Code | Meaning |
|------|---------|
| `RES_CAREER_REFERRAL_PROGRAMME_NOT_FOUND` | No active programme for this employer |
| `RES_CAREER_REFERRAL_REWARD_NOT_FOUND` | Reward not found (or wrong tenant) |
| `BIZ_CAREER_REFERRAL_REWARD_DUPLICATE` | A reward for this referral already exists |
| `BIZ_CAREER_REFERRAL_REWARD_IDEMPOTENCY_CONFLICT` | Idempotency key reused for a different target |
| `BIZ_CAREER_REFERRAL_REWARD_INVALID_STATE` | Transition not allowed from current status |
| `BIZ_CAREER_REFERRAL_REWARD_FROZEN` | Settlement frozen (disputed / terminal) |
| `BIZ_CAREER_REFERRAL_PLACEMENT_NOT_CONFIRMED` | Placement must be confirmed first |
| `BIZ_CAREER_REFERRAL_RETENTION_NOT_ELAPSED` | Retention window not yet elapsed |
| `BIZ_CAREER_REFERRAL_CONDITIONS_NOT_MET` | Conditions must be recorded before releasing |
| `BIZ_CAREER_REFERRAL_CHALLENGE_WINDOW_OPEN` | Challenge window still open |
| `BIZ_CAREER_REFERRAL_DISPUTE_ALREADY_OPEN` | A dispute is already open |
| `BIZ_CAREER_REFERRAL_NO_ACTIVE_DISPUTE` | No dispute to resolve |

All codes are surfaced as text so assistive technology can announce the rejection reason.

## Data retention

Reward records including transition history are retained indefinitely (audit trail).  Private payment fields (`payerRef`, `recipientPayoutRef`) are stored encrypted at rest and are not replicated to analytics pipelines.  Candidate narrative text, identity evidence, and contact details are never written to this module.

## Migrations

New collections:
- `career_referral_reward_programmes` — employer reward programme versions.
- `career_referral_rewards` — per-referral reward reservations.

Both collections are tenant-scoped (`tenantId`).  Existing career collections are unaffected.

## Rollout and rollback

**Rollout**: land the module, wire into `AppModule`, run the migration to create indices.  No existing route or collection is modified.

**Rollback**: remove the `CareerReferralModule` import from `AppModule` and drop the two new collections.  No other module depends on `CareerReferralModule`.

## Corresponding CAREER-135 work in other repositories

- Frontend: `Gen-x-academy/chainVerse-frontend` — UI for referee reward status and dispute filing.
- On-chain: settlement `transactionRef` is an opaque external reference.  Nothing is written to a public ledger; the payout mechanism is an off-chain payment integration injected via `payerRef`.
