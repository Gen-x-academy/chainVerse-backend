# Capstone guardian consent (CAPSTONE-051)

Backend support for guardian consent when a capstone participant requires
it (minor participant, institutional policy, fieldwork/travel, or sensitive
data processing). Module: `src/capstone-guardian-consent/`, registered in
`src/app.module.ts`, routes under
`/capstone-guardian-consent/tenants/:tenantId` with Swagger/OpenAPI
annotations (`ApiTags('Capstone Guardian Consent')`, bearer auth).

## Lifecycle

1. **Requirement** — admin/moderator records basis, required scopes
   (`project_participation`, `fieldwork_or_travel`, `data_processing`,
   `media_recording`, `public_showcase`) and the material terms
   version + SHA-256 hash presented to guardians.
2. **Verified relationship** — admin/moderator records an opaque
   `verifiedRelationshipRef` from the verification provider, relationship
   kind and verification status/expiry. Identity evidence itself is never
   accepted or stored.
3. **Grant** — the guardian (or an admin/moderator recording the
   attestation) grants a subset of the required scopes against the current
   material version/hash, with an expiry at most 366 days ahead. A new
   grant supersedes prior live grants from the same guardian that it fully
   covers; partial grants accumulate scope by scope. History is append-only.
   A grant also stops being compliant once the relationship verification
   lapses, even before the consent itself expires.
4. **Expiry / revocation** — expiry is evaluated lazily on read; revocation
   is terminal and reason-coded (`guardian_request`, `relationship_ended`,
   `safeguarding_concern`, `administrative`), never free text.
5. **Re-consent after material changes** — a material change bumps the
   requirement version (optimistic concurrency via `expectedVersion`);
   earlier grants immediately read as `reconsent_required` until the
   guardian grants against the new material version.

Standing (`GET .../standing`) reports `not_required`, `missing`,
`partial`, `current`, `expired`, `revoked` or `reconsent_required` with
granted/missing scopes. Other capstone modules enforce consent via
`CapstoneGuardianConsentService.assertConsent(tenantId, projectId,
participantId, scope)`, which throws `BIZ_GUARDIAN_CONSENT_REQUIRED`.

## Authorization and privacy boundaries

- Deny-by-default, tenant-scoped: a tenant claim, when present, must match
  the path tenant; repositories are bucketed by tenant.
- Requirements, relationships and material changes: admin/moderator only.
- Grants/revocations: the named guardian, or admin/moderator. A participant
  can never act as their own guardian (`BIZ_GUARDIAN_SELF_CONSENT_DENIED`).
- The verified relationship reference is visible only to admin/moderator
  and the guardian; participant and standing views are minimised.
- Stored data is references, scope codes, status and hashes only. Guardian
  identity documents, contact details, dates of birth, consent-form bodies
  and free-text reasons never enter records, audit entries, logs, events or
  public ledgers. Audit entries are metadata-only (actor, action, resource
  id, hashes, outcome).

## Idempotency, concurrency, dependency failures

- Every mutation requires an `idempotencyKey`; same key + payload replays,
  same key + different payload returns 409 `BIZ_IDEMPOTENCY_KEY_REUSED`.
- Mutations are serialised per tenant, and an identical live grant returns
  the existing decision, so concurrent retries cannot duplicate consent,
  membership or notification side effects.
- The optional `GUARDIAN_CONSENT_NOTIFIER` port sends re-consent reminders
  with identifiers/scope codes only; notifier failure is audited and never
  rolls back the material change.
- Stable errors: `BIZ_GUARDIAN_CONSENT_REQUIRED`,
  `BIZ_GUARDIAN_CONSENT_STALE`, `BIZ_GUARDIAN_RELATIONSHIP_UNVERIFIED`,
  `BIZ_GUARDIAN_SELF_CONSENT_DENIED`,
  `BIZ_GUARDIAN_CONSENT_INVALID_TRANSITION`,
  `RES_GUARDIAN_CONSENT_REQUIREMENT_NOT_FOUND`,
  `RES_GUARDIAN_RELATIONSHIP_NOT_FOUND`, `RES_GUARDIAN_CONSENT_NOT_FOUND`.

## Dependencies, persistence, rollout and rollback

- No new packages or environment variables. Persistence is in-memory and
  tenant-keyed (same pattern as capstone-conduct); a durable adapter must
  enforce unique `(tenantId, projectId, participantId)` requirements and
  append-only consent decisions. No migration is needed for this change;
  when the adapter lands, backfill is a straight copy of the record shapes
  in `capstone-guardian-consent.types.ts`.
- Background processing: none required — expiry and re-consent standing are
  evaluated lazily; reminders go through the optional notifier port.
- Rollout is additive and opt-in per module via `assertConsent`. Rollback
  removes the module registration; in-memory state is discarded and consent
  must be re-collected after re-deploy until persistence lands.
- Accessibility: API-only change; consent capture UX (including accessible
  guardian flows) belongs to the frontend work item below.

## Corresponding CAPSTONE-051 work in other repositories

- `Gen-x-academy/chainVerse-frontend` #1477 (closed) — guardian consent UX.
- `Gen-x-academy/chainVerse-onchain` #1399 (closed) — on-chain specs.
  No guardian identity or consent payloads go on-chain; only hashes/status
  references may be anchored by that layer.
