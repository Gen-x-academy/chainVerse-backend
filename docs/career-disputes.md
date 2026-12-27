# CAREER-136: Reference and referral disputes

Lets the people and employers involved in a professional reference (CAREER-132) or a referral reward
(CAREER-135) dispute it, answer each other, get a reasoned decision, and appeal once.

Code: `src/career-dispute/`. Collection: `career_disputes`.

## Lifecycle

```text
open -> decided -> final
            \-> appealed -> final
open -> withdrawn
```

| Step | Rule |
| --- | --- |
| Filing | A party files against another party. A reserved reward is frozen until the dispute concludes |
| Response | The other side has 10 days. No decision until they answer or the deadline passes after they were notified |
| Decision | A moderator with no stake decides, gives reasons both sides can read, and lists remedies |
| Appeal | Either side, once, within 14 days. The other side has 7 days to answer. A different moderator decides |
| Conclusion | Remedies run only once the outcome is final; then the item is free for another dispute |

The claimant can withdraw before a decision, and may file again. A decided claim cannot be refiled.

## What can be disputed

| Item | Categories | Remedies |
| --- | --- | --- |
| `professional_reference` | Candidate: correction, duplicate, fraud, eligibility, retaliation. Referee: correction, duplicate, fraud, authorship, relationship, retaliation. Employer: correction, duplicate, fraud, authorship, relationship | `record_correction`, `cancel_reference` |
| `referral_reward` | correction, attribution, duplicate, fraud, eligibility, payment, retaliation | `record_correction`, `release_reward`, `refund_reward` |

`record_correction` puts the finding on record without changing the item. If a reward has already been paid
out or expired, or a reference has already ended, the remedy is reported with `applied: false`.

Only one dispute per item can be in progress. New item types plug in through `DisputeSubjectAdapter`; the
CAREER-133 attestations and CAREER-134 referrals can be added there once those are merged.

## Due process

- Both sides see every statement, every decision and the reasons.
- Evidence can be marked `moderator_only`. The other side is told how many items are withheld, and a
  decision that cites withheld evidence is refused.
- Decisions carry the revision the moderator reviewed, so a late statement forces another look.
- Moderators cannot act if they are named on the item or belong to its employer.
- Referees have no account. They file and reply through signed links. Their contact details are erased when
  they answer a reference request, so they cannot be notified; disputes against a referee are refused
  rather than decided without them. A referee who files must check their link for updates, including a
  7-day appeal answer; the link lasts 180 days.

## API

| Method | Path under `/career` | Who |
| --- | --- | --- |
| POST | `/disputes` | Party; `organizationId` files as an employer (owner/admin) |
| GET | `/disputes`, `/disputes/:id` | Party |
| POST | `/disputes/:id/statements`, `/appeal` | Party |
| POST | `/disputes/:id/withdraw` | Claimant |
| GET | `/disputes/moderation/queue`, `/disputes/:id/moderation` | Moderator |
| POST | `/disputes/:id/decisions` | Moderator |
| POST | `/referee-disputes` | Referee, CAREER-132 link |
| POST | `/referee-disputes/view`, `/statements`, `/appeal`, `/withdraw` | Referee, dispute link |

### Stable errors

| Code | Status | Meaning |
| --- | --- | --- |
| `RES_CAREER_DISPUTE_NOT_FOUND` | 404 | Missing, or you are not a party (never says which) |
| `VAL_CAREER_DISPUTE_INVALID` | 400 | Outcome and remedies do not fit together or the item |
| `BIZ_CAREER_DISPUTE_NOT_ALLOWED` | 422 | Category or respondent not available to you |
| `BIZ_CAREER_DISPUTE_ALREADY_FILED` | 409 | Same claim already filed |
| `BIZ_CAREER_DISPUTE_SUBJECT_BUSY` | 409 | Another dispute about the item is in progress |
| `BIZ_CAREER_DISPUTE_IDEMPOTENCY_CONFLICT` | 409 | Key reused for different content |
| `BIZ_CAREER_DISPUTE_CHANGED` | 409 | Reload and review again |
| `BIZ_CAREER_DISPUTE_INVALID_STATE` | 422 | Not allowed from the current status |
| `BIZ_CAREER_DISPUTE_RESPONSE_PENDING` | 422 | The other side can still answer, or was not notified yet |
| `BIZ_CAREER_DISPUTE_EVIDENCE_NOT_SHARED` | 422 | Decision cites evidence one side cannot see |
| `AUTH_INSUFFICIENT_PERMISSIONS` | 403 | Role, membership or conflict of interest |

## Privacy, integrity and retention

- Statements and reasons are AES-256-GCM encrypted, bound to their dispute and entry. Evidence is stored as
  opaque ids only; URLs are rejected.
- Audit entries, events and notifications hold the dispute id, status and revision. They never hold the
  category, statements, evidence, reasons or parties. (Audit entries record who acted, as everywhere.)
- History is append-only and chained with keyed digests. Reads return `historyIntact`, which is false if
  history, a decision, a statement or a remedy result was altered in the database. Replaced decisions stay
  on record.
- Statements, reasons and evidence ids are erased 730 days after conclusion. Outcomes, remedies and digests
  remain, so the record can still be verified.

## Retries, jobs and integrations

- Changes are compare-and-set on `revision`; unique indexes cover retries, refiling and one live dispute per
  item. Reward and reference hooks (`holdForDispute`, `concludeDispute`, `cancelForDispute`) are idempotent
  per dispute.
- Releasing a reward extends its expiry by the time it was frozen.
- `career.dispute.status_changed` carries `eventId` (`<disputeId>:<revision>`), `disputeId`, `subjectType`,
  `status` and `revision`. Consumers should de-duplicate on `eventId`.
- Notices use the existing in-app notifications, with ids that make redelivery harmless. Opt-outs do not
  apply, because deadlines depend on them.
- A job runs every 10 minutes and is safe on several instances. It closes appeal windows, erases expired
  text, and finishes holds, remedies, notices and events that failed.
- If an employer has no owner or admin, notice cannot be delivered and the dispute waits until one exists.

## Accessibility

Show deadlines as dates in text, not only countdowns; label each statement with its side; explain withheld
evidence in words; and move focus to the error when a request fails.

## Rollout and rollback

One additive collection and no backfill. Build its indexes before enabling traffic. It uses the existing
`CAREER_REFERENCE_INTENT_SECRET` and `CAREER_REFERENCE_ENCRYPTION_KEY` and returns 503 without them.
Rotating the secret invalidates referee links and makes `historyIntact` false for older disputes; there is no
dual-key support yet. Before rolling back, let open reward disputes conclude or resolve them through the
reward API, since they hold rewards frozen. Then remove `CareerDisputeModule` from `AppModule` and keep the
collection.

## CAREER-136 in other repositories

- Web client: filing, response, appeal and moderation screens, and the referee link pages.
- API client packages: mirror the enums, limits and error codes.
- Evidence store: issues the opaque evidence ids and enforces who can open them.
- Contracts: nothing to anchor; disputes stay off-chain.
