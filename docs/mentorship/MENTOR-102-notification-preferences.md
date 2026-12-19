# MENTOR-102: Mentorship notification preferences

Module: `src/mentorship/notification-preferences`. Endpoints under `/mentorship/notification-preferences`. Issue: #1412.

## What it does

Lets a user choose, per category and per channel, which mentorship notices they receive, with a clear line between notices they may turn off and notices the platform must send.

- Categories: `applications`, `proposals`, `sessions`, `tasks`, `payments`, `safety`, `marketing`.
- Channels: `in_app`, `email`, `push`. (No push provider exists yet. The preference is stored and honoured so it works the day one is added.)
- Also stored: `locale` (`en`, `es`, `fr`), IANA `timezone`, and quiet hours (`enabled`, `start`, `end`, local `HH:mm`, may wrap midnight).

| Endpoint | Purpose |
| --- | --- |
| `GET /catalog` | Categories, channels, locked channels and the mandatory-notice list, for rendering settings and the disclosure |
| `GET /` | My preferences. Defaults if never saved. Reading never creates a record. |
| `PATCH /` | Partial, absolute, idempotent update. Optional `expectedVersion`. |
| `GET /history` | My recent changes, newest first |

OpenAPI comes from the controller and DTO decorators.

## Rules

- **Own preferences only.** No user id exists in any path, query or body. The owner is always the authenticated `sub`. Unknown fields such as `userId` are rejected with 400. Admins have no access to other users' preferences (deny by default).
- **Mandatory notices cannot be mistaken for marketing.** Every notice kind in `notice-catalog.ts` is `mandatory_transactional`, `optional_transactional` or `marketing`. Marketing kinds can never be mandatory, urgent or locked, and non-marketing kinds can never be marketing. A catalog test enforces this. The catalog endpoint returns each mandatory notice with its label and channels plus a plain-language disclosure.
- **Locked channels.** If a mandatory notice in a category uses a channel (for example payment receipts use `in_app` and `email`), that channel cannot be turned off for the category. Trying returns `422 MENTOR_PREF_MANDATORY_LOCKED` with `details.locked` listing the category, channel and the notices that need it. Nothing is saved. The delivery decision also enforces the floor, so a legacy record cannot suppress a mandatory notice.
- **Marketing is opt-in.** All marketing channels are off by default and are sent only after an explicit opt-in, and only on the chosen channels.
- **Applies promptly.** `resolveDelivery(userId, kind, now)` reads the stored preferences on every call, with no cache. A change affects the very next send, including notices already waiting in the outbox.
- **Quiet hours are time-zone aware.** Evaluated in the user's IANA zone with `Intl`, including windows that wrap midnight, half-hour zones and daylight-saving changes. During quiet hours `email` and `push` are held until the window ends and `in_app` is still delivered. Held notices are deferred, never dropped. Urgent notices (`safety.alert`, `safety.case_update`, `payment.failed`) ignore quiet hours. Start and end must differ.
- **Changes are auditable.** Each real change increments `version` and appends `{version, at, actorId, changes[{path, from, to}]}` to the user's history in the same atomic update as the change, so a change and its record cannot diverge. The most recent 100 entries are kept per user. Every change also emits the event `mentorship.notification_preferences.changed` (user id, version, changed paths) for long-term retention in the log pipeline.
- **Retries do not duplicate effects.** Values are absolute. A repeated request computes no difference, writes nothing, adds no history and returns `changed: false`. Concurrent identical requests apply once. Writes are conditional on the version they were computed from, so concurrent edits are retried on top of the latest state and never overwrite it (a lost-update test forces that interleaving). `expectedVersion` returns `409 MENTOR_PREF_VERSION_CONFLICT` with `details.currentVersion` when stale.

## Errors

`MENTOR_PREF_MANDATORY_LOCKED` (422), `MENTOR_PREF_VERSION_CONFLICT` (409), standard validation 400s (bad time zone, bad `HH:mm`, unsupported locale, unknown category or channel, non-boolean toggles, equal quiet-hours start and end). Non-boolean values are rejected rather than coerced, even though the global pipe uses implicit conversion.

## Telemetry

`mentorship_notification_prefs_updates_total{outcome=changed|noop}`, `mentorship_notification_prefs_rejected_total{reason=mandatory_locked|version_conflict|contention}`.

## Dependencies and privacy

- Depends on the global `JwtAuthGuard` and the shared `MentorshipTelemetry`. No other module.
- Stores booleans, a locale, a time zone and times. No message content, no contact details. The time zone is the most identifying field and is used only for quiet hours.
- Consumed by MENTOR-103 through `NotificationPreferencesService.resolveDelivery`.

## Rollout

1. Safe to deploy first: nothing sends differently until MENTOR-103 consults it. Users with no record get the defaults.
2. Create the unique index on `userId` before traffic on large clusters.
3. If the notice catalog changes which channels are locked, users keep their stored choices. The delivery decision applies the floor, so a newly locked channel is honoured immediately without a migration.

## Known limits and follow-ups

- Preference history keeps the last 100 changes per user. Longer retention relies on the change event.
- No push provider exists, so `push` choices have no effect yet.
- Notice kinds for sessions, tasks, payments, safety and marketing are classified here, but their senders belong to those tracks. MENTOR-103 ships templates only for application, proposal and engagement notices.
- Translations are limited to `en`, `es` and `fr`.

## Other ChainVerse repositories

This work item is shared with other ChainVerse repositories, which were not available while this was written, so their issue links are not listed. Clients should render settings from `GET /catalog` rather than hard-coding categories, channels or locked state, and should show the returned disclosure next to locked channels.
