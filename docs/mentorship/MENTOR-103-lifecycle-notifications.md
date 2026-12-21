# MENTOR-103: Reliable lifecycle notifications

Module: `src/mentorship/lifecycle-notifications`. Operations API under `/mentorship/notifications/outbox`. Issue: #1413.

## What it does

Turns mentorship lifecycle events into templated, localized notices, delivered through an outbox so that a domain commit never depends on a provider being up.

| Domain event | Notice kind | Recipients |
| --- | --- | --- |
| `mentorship.proposal-created` | `proposal.created` | The side that did not create it. Coordinator and system proposals notify both. |
| `mentorship.proposal-adjusted` | `proposal.adjusted` | Both |
| `mentorship.proposal-closed` | `proposal.closed` (status: declined, withdrawn, expired, replaced) | Both, except whoever closed it |
| `mentorship.engagement-activated` | `engagement.activated` | Both |

Channels: `in_app` and `email`. Push is not delivered because no provider exists.

**Not handled here:** application decisions. The existing `MentorshipDecisionDispatcher` already notifies applicants through its own outbox, and handling them twice would send duplicates. Session, payment, task, safety and marketing notices are classified in the shared notice catalog (MENTOR-102) but have no templates or senders yet. They belong to their own tracks and plug in by adding a template and calling `LifecycleNotificationsService.enqueue`.

## How reliability is achieved

- **Domain commits do not depend on provider uptime.** Listeners are `async` and only write outbox rows (a local database write). They swallow and count every error (`mentorship_notification_enqueue_errors_total`), so they cannot fail or slow the domain operation that emitted the event. Providers are called only by the dispatcher.
- **At most once per event, recipient and channel.** One row per `(event, recipient, channel)` with a unique `dedupeKey`. Re-delivered events and concurrent enqueues create each row once. A new terms version is a new event.
- **Leases.** The dispatcher (every 15 s, safe on any number of instances) claims one row at a time, oldest due first, with a 2 minute lease. Every state change is conditional on still holding the lease, so a slow worker whose lease was recovered cannot overwrite a newer state.
- **Retries.** Retryable failures back off exponentially (30 s base, 1 h cap, plus or minus 20 percent jitter) up to `MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS` (default 6), then the row is dead-lettered. Permanent failures dead-letter at once.
- **Unknown outcome policy, per channel.** If a send may or may not have reached the provider (worker died mid-send, timeout, reset, unrecognised error): `in_app` retries, because it is an upsert on the dedupe key and therefore exactly-once. `email` is dead-lettered as `UNKNOWN_OUTCOME`, because email has no idempotency key and a retry could send a duplicate. The trade-off is explicit: a rare crash can dead-letter an email that was in fact sent, which an operator sees and can requeue or ignore, in preference to silently sending twice.
- **Dead letters** are observable (log line with ids and a machine code, counter, stats endpoint) and recoverable (requeue).
- **Honest email status.** `EmailService.send` resolves without sending when SMTP is not configured. The adapter checks the same configuration first and marks such rows `suppressed` (`channel_unavailable`) instead of `sent`. Email goes only to verified addresses (`email_unverified` otherwise).
- **Preferences are applied at send time** (MENTOR-102 `resolveDelivery`), not enqueue time, so an opt-out made while a notice waits is honoured. Mandatory notices keep their required channels. Quiet hours hold email in the user's time zone until the window ends. A deferral does not use up an attempt.

## Safe template data

Templates (`en`, `es`, `fr`) accept only allow-listed parameters whose values come from a closed set defined next to the template. No free text can enter: no names, no message content, no user input. The renderer uses own-property checks, so `constructor` or `__proto__` cannot be smuggled in as a value or locale. Output is plain text and must not be rendered as markup. An unknown locale falls back to English. Emails append a footer saying either that the user can choose notifications, or, for mandatory notices, that the message is required and cannot be turned off.

Rows store ids and closed-set values only. Failures store a machine code, never a provider message. Logs and metrics carry kinds, channels, ids and codes, never addresses, titles or bodies. A test asserts this across success, failure and dead-letter paths.

## Operations API (administrators only, deny by default)

| Endpoint | Purpose |
| --- | --- |
| `GET /stats` | Count per status and how long the oldest pending row has waited |
| `GET /dead?limit` | Dead letters: id, kind, channel, recipient id, attempts, code |
| `POST /:id/requeue` | Idempotent. Dead rows and rows suppressed as `channel_unavailable` or `email_unverified` return to pending with a fresh budget. A user opt-out is never overridden (409). |

Non-admin roles get 403 (`MENTOR_ACCESS_DENIED`). There is no endpoint to create or send a notification, so one cannot be forged. Errors: `MENTOR_NOTIF_NOT_FOUND` (404), `MENTOR_NOTIF_NOT_REQUEUEABLE` (409).

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `MENTORSHIP_NOTIFICATIONS_ENQUEUE_ENABLED` | `true` | `false` stops creating rows |
| `MENTORSHIP_NOTIFICATIONS_DISPATCH_ENABLED` | `true` | `false` stops sending. Rows accumulate and send when re-enabled. |
| `MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS` | `6` | Attempts before dead-letter |

SMTP uses the existing `smtp.*` and `email.*` settings.

## Telemetry

`mentorship_notification_outbox_total{event=enqueued|duplicate|sent|retry|deferred|suppressed|dead, kind, channel, reason}`, `mentorship_notification_enqueue_errors_total{kind}`, `mentorship_notification_dispatch_errors_total`, `mentorship_notification_admin_denied_total`. Suggested alerts: `dead` rate above zero, `oldestPendingLagSeconds` above a few minutes, any `enqueue_errors`. Event: `mentorship.notification.requeued`.

## Dependencies

MENTOR-102 (`NotificationPreferencesService`, notice catalog), the in-memory domain event bus, `NotificationModule` data (the `Notification` collection), `EmailService`, the `Student` and `Tutor` collections for addresses, global `JwtAuthGuard`.

## Privacy boundaries

Addresses are read only inside the dispatcher at send time and passed to the email provider. They are not stored on outbox rows and not logged by this module. Note that the existing `EmailService.send` logs the recipient address and subject at info level. That is outside this change but worth fixing, because it is the one place an address reaches logs.

## Rollout

1. Deploy with `MENTORSHIP_NOTIFICATIONS_DISPATCH_ENABLED=false`. Rows are created and visible in `/stats`, nothing is sent.
2. Check stats and a sample of rows, then enable dispatch for a short window and watch `dead` and `retry`.
3. Add a unique partial index on the `notifications` collection over `userId` and `metadata.dedupeKey`. The in-app upsert is exactly-once while one worker holds a row's lease, and the index makes it exactly-once under any interleaving. It was not added here because that schema belongs to another module.
4. Index builds: unique `dedupeKey`, and `(status, nextAttemptAt)` on the outbox.
5. Have a native speaker review the Spanish and French copy before enabling for those locales. It was written to be short and neutral but has not been reviewed by one.

## Known limits and follow-ups

- **A lost event cannot be recovered.** The event bus is in-process and non-transactional. If the process dies after a domain commit but before the listener writes its rows, that notice is lost. A true transactional outbox needs the domain service to write the row in the same database transaction. That means changing the domain services and their module wiring, which is a separate change. This PR makes the delivery half reliable and the enqueue half cheap and isolated.
- Notices for sessions, payments, tasks, safety and marketing need their templates and senders from their own tracks.
- The application-decision dispatcher does not yet consult preferences or the shared dedupe scheme. Folding it into this outbox is a follow-up.
- Dead-lettered email rows may sometimes have been delivered (see the unknown outcome policy).

## Other ChainVerse repositories

This work item is shared with other ChainVerse repositories, which were not available while this was written, so their issue links are not listed. Clients can rely on in-app notifications arriving in the existing `Notification` collection with `type: "mentorship"`, plain-text `title` and `message`, and `metadata` holding `kind`, the relevant ids (`proposalId`, `engagementId`, `programId`) and `dedupeKey`. Use the ids for deep links. Do not render `message` as HTML.
