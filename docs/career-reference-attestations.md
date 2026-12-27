# CAREER-133: Referee consent and attestations

Builds on [CAREER-132 reference requests](./career-references.md). That work item lets a referee
accept or decline a request. This one lets a referee who accepted confirm the relationship, answer the
requested claims, set a reuse and expiry policy, and sign the exact version they reviewed.

Code: `src/career-attestation/`. Collection: `career_reference_attestations`.

## Lifecycle

```text
draft -> active -> expired
draft -> abandoned
active <-> suspended
active | suspended -> revoked | expired
```

`revoked`, `expired` and `abandoned` are terminal. Each change appends to `history` (revision, from, to,
actor type, reason code, time), so a revoked attestation stays verifiable as revoked. There is one
attestation per request; correcting a signed one means revoking it (`referee_correction`) and answering
a new request.

1. **Accept** the request with the existing `POST /career/references/intents/respond`.
2. **Prepare** with the same referee intent. Repeating the same content returns the same version.
   Different content creates the next version and invalidates the previous signing intent.
3. **Sign** with the signing intent, the digest and `consent: true`. Signing is rejected if the content
   changed, or the request was cancelled or expired. A retry returns the original result.
4. **Revoke** with the management intent returned at signing, valid until the attestation expires.

## What is bound

The SHA-256 `digest` covers: attestation id, content version, consent version, pseudonymous issuer and
subject references, purpose (type, keyed digest, employer, opportunity), relationship, every claim with
its assessment and statement digest, and the reuse/expiry policy. The platform `seal` (HMAC) binds that
digest to the issue time and expiry. Reads recompute the seal, so a record altered in the database is
reported as not valid. Revocation status is live state and is checked on every read.

"Signing" is explicit consent through an emailed, single-purpose, HMAC-authenticated link. It proves
control of the contact the candidate named. It is not a public-key signature by the referee, and it
cannot be verified offline by a third party.

Intents and digests derive separate keys per domain under `chainverse:career-attestation:*:v1`
(signing, management, seal, issuer, subject, purpose, statement, fingerprint). A request, signing or
management intent cannot be used in place of another.

## API

| Method | Path | Who |
| --- | --- | --- |
| POST | `/career/attestations/prepare` | Referee, accepted request intent |
| POST | `/career/attestations/sign` | Referee, signing intent (1 hour) |
| POST | `/career/attestations/revoke` | Referee, management intent |
| POST | `/career/attestations/verify` | Public, needs id and digest; returns validity, version and dates only |
| GET | `/career/attestations/me`, `/career/attestations/:id` | Candidate, own signed attestations |
| POST | `/career/attestations/:id/withdraw` | Candidate; permanent |
| POST | `/career/attestations/:id/shares` | Candidate, within the referee's policy |
| DELETE | `/career/attestations/:id/shares/:organizationId` | Candidate |
| GET | `/career/organizations/:organizationId/attestations/:id` | Owner/admin of an employer it is shared with |
| GET, POST | `/career/attestations/:id/moderation` | Moderator: read; suspend, restore, revoke |

### Stable errors

| Code | Status | Meaning |
| --- | --- | --- |
| `RES_CAREER_ATTESTATION_NOT_FOUND` | 404 | Missing, not visible to the caller, or an unusable intent (never says which) |
| `VAL_CAREER_ATTESTATION_INVALID` | 400 | Claims, relationship or policy do not fit the request |
| `BIZ_CAREER_ATTESTATION_STALE_VERSION` | 409 | Content changed; review and sign the latest version |
| `BIZ_CAREER_ATTESTATION_INVALID_STATE` | 422 | Not allowed from the current status |
| `BIZ_CAREER_ATTESTATION_REUSE_DENIED` | 422 | Outside the referee's reuse policy |
| `AUTH_INSUFFICIENT_PERMISSIONS` | 403 | Role or membership does not allow it |

## Reuse and authorization

- `single_opportunity`: only the employer named in the request.
- `candidate_controlled`: the candidate may share with up to `maxEmployers` active employers. Withdrawn
  shares still count, because that employer may already have read it.
- Opportunity requests are shared with their named employer at signing; the candidate consented to that
  when making the request.
- Employer reads need an owner/admin membership, a live share, an active employer profile and a usable
  attestation. Everything else gives the same 404.
- Moderators cannot act on attestations about themselves. Platform administrators have no access.

## Privacy and retention

- Private statements are AES-256-GCM encrypted, bound to the attestation id and version. Employers with
  a live share and moderators can read them; the candidate can only if the referee allowed it. Each
  employer and moderator read is audited.
- Audit entries and events hold ids, status, version, revision and reason codes. They never hold
  statements, claims, purpose text, contact details or intents.
- Statements are erased 180 days after revocation or expiry, and immediately when a draft is abandoned.
  Keyed digests remain so history stays verifiable.
- `career.attestation.status_changed` carries `eventId` (`<id>:<revision>`), `attestationId`, `status`,
  `version` and `revision`. Consumers should de-duplicate on `eventId`. Nothing is written to a ledger.

## Jobs, concurrency and recovery

Status, version and share changes are compare-and-set updates, and `referenceId` is unique, so concurrent
or retried requests create one attestation, one signature and one event. A job runs every 10 minutes and
is safe on several instances. It expires attestations, abandons unsigned drafts, revokes attestations
whose request was cancelled, erases statements past retention, and republishes events whose listener
failed. Reads check expiry and cancellation themselves and do not wait for the job.

## Accessibility

Clients must show the full preview (relationship, each claim, reuse, expiry, who can read statements)
before enabling consent, label assessments with text and not only colour, and move focus to the error
when a stale version is returned.

## Rollout and rollback

No new configuration: it uses `CAREER_REFERENCE_INTENT_SECRET` and `CAREER_REFERENCE_ENCRYPTION_KEY`, and
returns 503 without them. The migration is one additive collection; build its indexes (the unique
`referenceId` index is required) before enabling traffic. No backfill. Rotating the intent secret
invalidates existing seals and management intents; there is no dual-key support yet.

To roll back, remove `CareerAttestationModule` from `AppModule`. Keep the collection and keys.

## CAREER-133 in other repositories

- Web client: referee prepare/review/sign/revoke screens, and candidate sharing and withdrawal.
- API client packages: mirror the enums, limits and error codes.
- Notifications: subscribe to the status event; the backend does not send email for it yet.
- Contracts: nothing to anchor; attestations stay off-chain.
