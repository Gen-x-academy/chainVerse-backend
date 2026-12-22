# CAREER-132: Professional reference requests

## Scope and lifecycle

The Career API supports candidate-initiated requests to an email address,
including referees who do not have a platform account. If the address matches
an existing student or tutor account, that account must be verified and active.
A request may disclose either an exact reusable career purpose or an active
opportunity owned by the supplied active employer tenant. Opportunity IDs must
appear in that employer profile's
`activeOpportunityIds`; the API does not trust a candidate-supplied employer
name or tenant claim.

Lifecycle:

```text
pending -> accepted -> expired
pending -> declined
pending -> cancelled
accepted -> cancelled
pending -> expired
```

Only the candidate can create or cancel a request. The referee can inspect the
exact disclosure and accept or decline using the signed intent. An accepted
request is consent to the requested disclosure, not a published reference or
attestation. No narrative, reference document, reward, attribution, or
candidate identity evidence is collected by this work item.

Requests default to a 14-day expiry and may not exceed 30 days. The lifecycle
job expires requests, sends an initial invitation, and sends at most two
reminders at three-day intervals while the request is pending. Delivery retries
use a stable delivery key and bounded backoff.

## API contract

All responses use the standard API response envelope. Swagger tags and DTOs
define the versioned request and response shape.

| Method | Path | Authorization | Purpose |
| --- | --- | --- | --- |
| `POST` | `/career/references` | Candidate JWT | Create with explicit consent |
| `GET` | `/career/references/me` | Candidate JWT | List own requests |
| `GET` | `/career/references/:id` | Candidate JWT, owner only | Read own request |
| `POST` | `/career/references/:id/cancel` | Candidate JWT, owner only | Revoke pending/accepted request |
| `POST` | `/career/references/intents/inspect` | Signed intent | Show exact purpose, claims, expiry |
| `POST` | `/career/references/intents/respond` | Signed intent | Accept or decline |

Intent values are accepted in POST bodies, not URL paths or query strings.
Email links put the signed value in a URL fragment so browsers do not send it
to the web server as a request target. Public intent endpoints return the same
generic unavailable response for malformed, wrong-recipient, revoked, and
expired intents.

Stable error codes follow the common exception envelope:

- `CAREER_ROLE_INVALID`, `CAREER_PERMISSION_DENIED`, `CAREER_NOT_OWNER`:
  deny-by-default authorization failures.
- `VAL_INVALID_INPUT`: consent, purpose scope, contact format, or expiry is
  invalid.
- `RES_ALREADY_EXISTS`: a blocked pair, duplicate with different payload, or
  concurrent state conflict; the blocked-pair response is intentionally
  generic.
- `RES_NOT_FOUND`: resource or signed intent is unavailable.
- `CAREER_REFERENCE_ENCRYPTION_NOT_CONFIGURED`,
  `CAREER_REFERENCE_INTENT_SIGNING_NOT_CONFIGURED`,
  `CAREER_REFERENCE_CHANNEL_PROVIDER_UNAVAILABLE`,
  `PRIVATE_EMAIL_DELIVERY_UNAVAILABLE`: feature/provider configuration failure.

An identical create retry returns the canonical active request. A different
payload for the same candidate/referee/purpose returns conflict. A unique
MongoDB index on the keyed active-request fingerprint arbitrates concurrent
creates. Referee decisions and candidate cancellation use conditional state
updates; repeated matching decisions/cancellations do not create new history.

## Authorization, tenant boundaries, and moderation

- The Career permission matrix grants `reference:request` only to student and
  alumni roles, in own scope. An active personal candidate/alumni Career
  profile is required for create. Employer members, administrators, and
  moderators cannot create or revoke requests.
- The recipient is identified by a keyed fingerprint of the normalized contact,
  not a caller-supplied user ID. When the email matches a platform account, the
  account must be verified and active and is checked against the existing
  bidirectional mentorship block list. Requests are rejected generically if
  either party has blocked the other.
- Opportunity references require an active employer profile whose own
  organization ID and active opportunity list contain the requested scope.
  Reusable career requests have no employer tenant.
- There is no referee narrative or dispute evidence in this endpoint. Moderators
  cannot read request contact or disclosure through this API. Any future
  dispute/moderation workflow must use separate restricted storage and audited
  access; it must not copy private submissions to analytics or public events.

## Privacy and retention

- Referee contact is stored only as AES-256-GCM ciphertext with
  `career-reference:contact:v1` associated data. It is selected from MongoDB
  only by the delivery worker and is omitted from all API views.
- A separate key protects purpose-bound HMACs for intents, idempotency,
  recipient identity, and active-request uniqueness. Intent payloads contain
  only an opaque request ID, recipient fingerprint, and expiry; their signature domain is
  `chainverse:career-reference:referee-intent:v1`.
- Contact ciphertext is erased on acceptance, decline, cancellation, or
  expiry. Pending contact is retained only to support invitation and reminder
  delivery. Request purpose, requested claims, status, consent time, and
  lifecycle audit metadata remain subject to the platform's Career record
  retention schedule; no TTL deletion is enabled by this feature.
- Audit entries contain request ID, lifecycle status, purpose type, expiry,
  consent version, actor, and timestamps only. They never contain contact,
  signed intents, narratives, candidate identity evidence, dispute material,
  payment information, claims, or full disclosure text. No domain events,
  analytics, or ledger entries are emitted by this workflow.
- Email is sent with a private mail method that does not log recipient,
  subject, or body. Provider errors are logged with only an opaque request ID
  and a fixed error code.
- The current channel adapter supports email delivery to platform and external
  recipients. Phone/SMS requests fail closed until an SMS provider is wired.
  Deployments must use a provider that honors the stable delivery key for
  duplicate suppression; SMTP message IDs alone are not a universal exactly-
  once guarantee.
- The single encryption key has no automatic or dual-key rotation support.
  Retain it securely for as long as encrypted pending requests exist. Do not
  rotate it in place; a future keyring migration must support reading both key
  versions, re-encrypt pending contacts, verify delivery, and only then retire
  the old key.

## Accessibility and integration requirements

The consuming web client must show the exact purpose, each requested claim,
recipient channel, and expiry before candidate consent; it must expose status
and cancellation controls with keyboard and screen-reader labels. The referee
view must present the exact purpose and claims before accept/decline and must
not require color-only status cues. Localize interface labels and errors, but
never rewrite the stored disclosure text.

Related CAREER-132 work outside this repository:

- Web client: accessible request creation, explicit consent, request status,
  cancellation, referee intent inspection, and accept/decline screen.
- API contract/client packages: mirror enums, DTO limits, response envelope,
  and stable error codes without adding contact fields to telemetry.
- Notification integration: add SMS only with verified number ownership,
  preference handling, private-content safeguards, and delivery-key
  idempotency. Provider adapters must not log contact, intent, or disclosure.
- Opportunity service: keep employer-owned active opportunity references
  authoritative and notify this backend of suspension/closure semantics.
- Analytics/data pipeline: aggregate lifecycle counts only; exclude all
  request IDs, user IDs, claims, disclosures, contact, and intent values.

## Configuration, migration, rollout, and rollback

Set `CAREER_REFERENCE_ENCRYPTION_KEY` to a base64-encoded 32-byte key and
`CAREER_REFERENCE_INTENT_SECRET` to a separate random secret of at least 32
characters. Production configuration rejects missing values. Set
`CAREER_REFERENCE_PUBLIC_URL` to the front-end origin hosting the fragment
response route. Email delivery additionally requires existing SMTP settings.

Migration is additive: deploy the `career_professional_references` collection
and its indexes before enabling traffic. The unique partial index on
`activeDedupeKey` is required for concurrency safety. There is no backfill.
Roll out by configuring keys and the web route, building indexes, exercising
email delivery in staging, then enabling Career reference routes. Missing keys
or channel adapters fail closed with 503.

Rollback by disabling/removing the route and provider configuration; do not
delete request records or encryption keys during rollback. Existing pending
requests can no longer be delivered without the original key. A later
re-enable requires the retained keys and contact ciphertext to remain intact.
No destructive collection rollback is required.

## Validation and tests

Focused tests cover permission boundaries, encryption/tamper rejection,
domain-separated and expiring intents, duplicate/concurrent creation,
owner-only cancellation, block and employer/opportunity isolation,
referee-specific disclosure, expiry/reminder state transitions, and delivery
failure retry behavior. Integration tests should run against a replica-set
MongoDB so unique-index and concurrent-update behavior matches production.
