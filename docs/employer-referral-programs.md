# CAREER-134: Employer referral programs

A verified employer publishes a referral program with fixed terms. A referrer creates a referral against
those terms and passes a signed invite to the candidate, who decides whether to be referred and whether
the employer may see who they are.

Code: `src/career-referral-program/`. Collections: `career_employer_referral_programs`,
`career_employer_referrals`.

## Lifecycle

```text
Program:  draft -> published <-> paused -> closed      published | paused -> suspended -> paused
Referral: invited  -> accepted | declined | cancelled | expired | rejected
          accepted -> attributed | withdrawn | cancelled | superseded | expired | rejected
          attributed -> rejected (moderator only)
```

Each referral change appends to `history` (revision, from, to, actor type, reason, time).

## What an employer configures

| Setting | Rule |
| --- | --- |
| `eligibleRoles` | Must be in the employer's `activeOpportunityIds`; each carries an `opportunityVersion` |
| `referrerRules` | Who may refer (anyone, members, external only) and open referrals per referrer |
| `attributionWindowDays` | Counted from the candidate's acceptance |
| `duplicateHandling` | `first_accepted` keeps the first; `latest_accepted` replaces one not yet attributed |
| `reward` | Milestone, retention days, amount (integer minor units) and asset; 0 means no payment |
| `maxReferrals` | Cap on accepted plus attributed referrals |
| `exclusions` | Organization roles, conflicts that bar a referral even when disclosed, candidate cooldown |
| `termsText` | Shown to everyone |

"Verified" means an active employer profile with a current `domain` or `identity` badge. It is checked
when creating, publishing, resuming, referring and accepting.

A paid reward can be published only if the employer has an active CAREER-135 reward programme (stored under
`employer:<employer profile id>`) with the same asset and retention days and a high enough maximum.

## Immutable binding

Publishing appends a version in one atomic update; no code path edits a published version. The SHA-256
`digest` covers the organization, program, version, terms and reward programme version. Referrals store the
program version and digest plus the opportunity id and version, and keep those terms after later publishes.
Referrers and candidates send back the digest they reviewed; a mismatch returns 409. There is no opportunity
record on `main` yet, so `opportunityVersion` is stated by the employer. Publishing refuses to reuse a
version number for a changed title or to go backwards.

## Consent, conflicts and privacy

- The invite is an HMAC-signed, single-use intent valid for 14 days, under its own key domain
  (`chainverse:employer-referral:invite:v1`). CAREER-132 reference intents do not verify here. The referrer
  delivers it, so no candidate contact details are collected.
- The candidate must consent. Being visible to the employer is a separate choice, changeable at any time.
  Until they agree, the employer sees only that a referral exists for a role, without candidate or referrer.
  The employer cannot credit a hidden referral.
- Referrers see the status of their referrals but never who accepted.
- Self-referral is rejected. Current members of the employer cannot be referred to it.
- Referrers must declare conflicts, and members of the employer must declare `employer_staff`. The candidate
  answers separately; if they name a conflict the referrer did not, the referral is rejected for good.
- Events and audit targets hold ids, statuses and versions only. Events never name the candidate or referrer.
- Referral records are kept as history. Withdrawing hides the candidate but does not delete the record;
  there is no automatic erasure yet.

## API

| Method | Path under `/career` | Who |
| --- | --- | --- |
| POST | `/organizations/:organizationId/referral-programs` | Employer owner/admin |
| GET | `/organizations/:organizationId/referral-programs/:programId` | Employer owner/admin |
| PUT | `/organizations/:organizationId/referral-programs/:programId/draft` | Employer owner/admin |
| POST | `/organizations/:organizationId/referral-programs/:programId/publish`, `/status` | Employer owner/admin |
| GET | `/organizations/:organizationId/employer-referrals` | Employer owner/admin |
| POST | `/organizations/:organizationId/employer-referrals/:referralId/attribute` | Employer owner/admin, not a party |
| GET | `/referral-programs`, `/referral-programs/:programId` | Any signed-in user |
| POST | `/referral-programs/:programId/referrals` | Referrer (student or tutor account) |
| GET | `/employer-referrals/sent` | Referrer |
| POST | `/employer-referrals/:referralId/cancel` | Referrer |
| POST | `/employer-referrals/invites/inspect`, `/accept`, `/decline` | Candidate (student account) |
| GET | `/employer-referrals/received` | Candidate |
| PATCH | `/employer-referrals/:referralId/disclosure` | Candidate |
| POST | `/employer-referrals/:referralId/withdraw` | Candidate |
| POST | `/referral-programs/:programId/moderation` | Moderator outside the employer |
| POST | `/employer-referrals/:referralId/moderation` | Moderator outside the employer, not a party |

### Stable errors

| Code | Status | Meaning |
| --- | --- | --- |
| `RES_EMPLOYER_REFERRAL_PROGRAM_NOT_FOUND` | 404 | Missing, not published, or another tenant's |
| `RES_EMPLOYER_REFERRAL_NOT_FOUND` | 404 | Missing, not yours, or an unusable invite (never says which) |
| `VAL_EMPLOYER_REFERRAL_TERMS_INVALID` | 400 | Terms are inconsistent or a role is not active |
| `BIZ_EMPLOYER_REFERRAL_EMPLOYER_NOT_VERIFIED` | 422 | Employer inactive or badge missing/expired |
| `BIZ_EMPLOYER_REFERRAL_REWARD_NOT_FUNDED` | 422 | No matching reward programme |
| `BIZ_EMPLOYER_REFERRAL_STALE_REVISION` | 409 | Reload and review again |
| `BIZ_EMPLOYER_REFERRAL_IDEMPOTENCY_CONFLICT` | 409 | Key reused for a different request |
| `BIZ_EMPLOYER_REFERRAL_DUPLICATE` | 409 | Role already accepted, or placement already credited |
| `BIZ_EMPLOYER_REFERRAL_INVALID_STATE` | 422 | Not allowed from the current status |
| `BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE` | 422 | Program rules exclude this |
| `BIZ_EMPLOYER_REFERRAL_SELF_REFERRAL` | 422 | Referrer and candidate are the same |
| `BIZ_EMPLOYER_REFERRAL_UNDISCLOSED_CONFLICT` | 422 | A conflict was not declared |
| `BIZ_EMPLOYER_REFERRAL_CAP_REACHED` | 422 | Program or referrer limit reached |
| `BIZ_EMPLOYER_REFERRAL_DISCLOSURE_REQUIRED` | 422 | Candidate has not agreed to be shown |
| `AUTH_INSUFFICIENT_PERMISSIONS` | 403 | Role or membership does not allow it |

## Concurrency, retries and jobs

- Program edits are compare-and-set on `revision`; referral changes on `status` and `revision`.
- Unique indexes allow one accepted referral per employer, role and candidate, one credit per placement, and
  one referral per idempotency key. Caps use reserved slots, so concurrent requests cannot exceed them.
- `career.employer_referral.status_changed` has a stable `eventId` (`<referralId>:<revision>`); consumers
  should de-duplicate on it.
- A job runs every 10 minutes and is safe on several instances. It expires invites and attribution windows,
  frees slots left by a crash, and republishes events whose listener failed.

## Integration with rewards (CAREER-135)

Attribution does not move money. Finance reserves a reward through the existing reward API using the
referral id. Rejecting an attributed referral does not cancel a reward already reserved; use the reward
module's dispute or refund for that.

## Accessibility

Clients must show the full terms before enabling consent, present disclosure as its own labelled choice that
is not pre-selected, show status and errors as text, and move focus to the error when a request fails.

## Rollout and rollback

Two additive collections and no backfill. Build their indexes before enabling traffic, because caps and
duplicate rules depend on the unique ones. Invites use the existing `CAREER_REFERENCE_INTENT_SECRET`;
without it, creating or opening invites returns 503. Rotating it invalidates open invites. To roll back,
remove `CareerReferralProgramModule` from `AppModule` and keep the collections.

## CAREER-134 in other repositories

- Web client: program editor, referrer flow, candidate consent and disclosure screens.
- API client packages: mirror the enums, limits and error codes.
- Notifications: subscribe to the status event; the backend sends no email for it yet.
- Contracts: nothing to anchor; referrals stay off-chain.
