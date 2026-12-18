# MENTOR-099: Credential revocation and supersession

Revalidated against `main` at `794b3e9b451de6f182d70681a931563b3240a67c`.

## API and authorization

- `PUT /mentorship/credential-issuers/:issuerId` and
  `DELETE /mentorship/credential-issuers/:issuerId` are restricted to admins
  and moderators. Deactivation is soft and can be reversed by an administrator.
- Active registered issuers may issue credentials, revoke only credentials
  they issued, supersede only credentials they issued, and read their private
  credential history. Revoked or superseded states cannot be reversed.
- `POST /mentorship/credentials/:id/revoke` requires a reason from the published
  enum. `other` additionally requires a 10–500 character explanation.
- Superseding creates a new credential and links both records in the same Mongo
  transaction. Every issue and state change requires `X-Idempotency-Key`.
  Reusing a key with different content returns
  `BIZ_MENTOR_CREDENTIAL_IDEMPOTENCY_CONFLICT`.
- `GET /mentorship/credentials/:id/verify` returns current status and
  append-only public transition history. It omits the subject identifier,
  free-text reason details, and idempotency material.

## Persistence, dependencies, and operational behavior

Credential records, issuer registrations, and transition history use separate
Mongo collections. Supersession updates the old credential, inserts its
replacement, and appends the history event atomically; the deployment must use
a MongoDB replica set or sharded cluster that supports transactions. Unique
indexes enforce issuer-scoped idempotency keys and one replacement per
credential.

After commit, the service emits
`mentorship.credential.status-changed`, writes structured logs, and increments
OpenTelemetry counters. The history endpoint is the durable watcher interface;
consumers should deduplicate live events by `eventId` and reconcile from that
endpoint after gaps. No external credential data or raw tokens are emitted.

## Privacy and rollout

Do not place student personal data in credential titles, descriptions, external
IDs, or reason details. Public verification intentionally excludes subject IDs
and free-text details. Issuers should use opaque subject identifiers and
external credential IDs.

Rollout is additive: deploy the new collections and routes, then register
trusted issuer accounts through the admin endpoint. No existing records are
migrated, and issuance stays denied until an issuer is explicitly registered.
Monitor credential transition, replay, and rejection counters before enabling
issuers broadly. Rollback may disable the routes, but must not delete credential
or history records.

MENTOR-099 requires coordinated client and contract support in the frontend and
smart-contract repositories. Consumers must store credential IDs and follow
`supersededBy` when presenting corrected records; the on-chain verification
contract must treat revocation and replacement links as authoritative before
this workflow is advertised as fully on-chain.
