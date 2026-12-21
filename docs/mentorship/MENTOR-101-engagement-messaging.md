# MENTOR-101: Engagement-scoped messaging

Module: `src/mentorship/messaging`. Endpoints under `/mentorship/messaging`. Issue: #1410.

## What it does

One conversation per proposal. It continues, as the same thread, when the proposal becomes an engagement, so history is never split. Only the mentor and the mentee on that proposal can read or write it.

| Endpoint | Purpose |
| --- | --- |
| `POST /threads` | Open or fetch the thread for `proposalId` or `engagementId` (idempotent) |
| `GET /threads`, `GET /threads/:id` | My threads; one thread with live `writable` and `readableUntil` |
| `GET /threads/:id/messages?afterSeq&limit` | Messages in ascending `seq` |
| `POST /threads/:id/messages` | Send, idempotent per `clientMessageId` |
| `POST /threads/:id/messages/:mid/flags` | Participant report |
| `GET /moderation/flags`, `POST /moderation/flags/:id/resolve` | Moderator review: hide or dismiss |

OpenAPI is generated from the controller decorators (`@ApiOperation`, `@ApiResponse`, DTO `@ApiProperty`).

## Rules

- **Authorization is deny-by-default.** Membership is re-derived from the proposal on every request, never from the thread row. Admins and coordinators who are not participants get no read access. Every refusal (no such thread, not yours, inconsistent data) returns the same `404 MENTOR_MSG_THREAD_NOT_FOUND`, so existence cannot be probed. The reason is kept in the `mentorship_messaging_denied_total{reason}` counter only.
- **Closed-thread policy.** Writable while the proposal is `pending` or `activating`, or while the engagement is `active`. An accepted proposal with no engagement is treated as closed. Sending to a closed thread returns `409 MENTOR_MSG_THREAD_CLOSED` with a `reason`. Closed threads stay readable for `MENTORSHIP_MESSAGING_READ_ONLY_DAYS`, measured from when the scope actually closed (not when we noticed), then return `410 MENTOR_MSG_THREAD_EXPIRED`. A retry of a message that was already accepted still succeeds after close.
- **Stable order.** Each message gets a per-thread `seq` allocated atomically. Sequences are monotonic and unique. They can have gaps after a crash or a lost race, never duplicates or reordering. `(threadId, seq)` is unique.
- **Idempotency.** `clientMessageId` is unique per `(thread, sender)`. A retry with the same content returns the original message with `replayed: true`. The same key with different content returns `409 MENTOR_MSG_IDEMPOTENCY_CONFLICT`. Simultaneous retries create one message.
- **Attachments are references.** A message carries `attachmentIds` only: ids of the sender's own uploads that finished scanning `clean`, are pdf/png/jpeg, and are at most 10 MB; at most 3 per message. Name, type and size are copied from the upload record. No URL, storage key or caller-chosen file name is ever stored or returned. Someone else's upload and a missing upload are both reported as `not_found`.
- **Content never enters general logs.** Bodies are stored and returned to participants, and to a moderator for flagged messages only. They are never passed to a logger, a metric label, an error message or `details`. Telemetry carries ids and lengths. Request logs already omit bodies (the pino request serializer keeps only id, method and url). A test captures all logger and metric output across success, validation, denial and closed paths and asserts the body never appears.
- **Text contract.** Bodies are plain text, NFC-normalized, up to 4000 code points, with control and bidi-override characters rejected. Markup is allowed (mentors paste code), so clients must render as text, never as HTML.
- **Moderation hooks.** Provide `MESSAGE_MODERATION_HOOKS` (an array of `MessageModerationHook`). A hook returns `allow`, `flag` (accepted, queued for review) or `reject` (422 with only a stable code). A hook that throws never blocks sending: the message is accepted, flagged `moderation_unavailable`, and `mentorship_messaging_hook_errors_total` is incremented. No hooks are registered by default.
- **Reports and review.** One report per reporter per message (retry is a no-op). You cannot report your own message. Moderators (`admin`, `moderator`) see only flagged messages. `hide` leaves a tombstone for participants and keeps the evidence until retention. Resolving is idempotent. A different verdict on a resolved flag is `409`.
- **Retention.** A sweeper (every 5 minutes) closes idle threads whose scope ended and sets `retentionUntil = closedAt + MENTORSHIP_MESSAGING_RETENTION_DAYS`. After that it deletes message content, keeps the thread and flag rows, and clears flag notes. Threads with an unreviewed flag are never purged.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `MENTORSHIP_MESSAGING_ENABLED` | `true` | `false` makes sending return `503 MENTOR_MSG_DISABLED`. Reads stay available. |
| `MENTORSHIP_MESSAGING_READ_ONLY_DAYS` | `30` | Read window after close |
| `MENTORSHIP_MESSAGING_RETENTION_DAYS` | `365` | Content purge after close. Raised to the read-only value if lower. |

## Errors

All errors carry a stable `errorCode`: `MENTOR_MSG_SCOPE_NOT_FOUND` (404), `MENTOR_MSG_SCOPE_NOT_ACTIVE` (409), `MENTOR_MSG_THREAD_NOT_FOUND` (404), `MENTOR_MSG_THREAD_CLOSED` (409), `MENTOR_MSG_THREAD_EXPIRED` (410), `MENTOR_MSG_MESSAGE_NOT_FOUND` (404), `MENTOR_MSG_EMPTY` (422), `MENTOR_MSG_IDEMPOTENCY_CONFLICT` (409), `MENTOR_MSG_ATTACHMENT_REJECTED` (422, `details.attachments[].reason`), `MENTOR_MSG_REJECTED_BY_POLICY` (422, `details.code`), `MENTOR_MSG_CANNOT_FLAG_OWN` (422), `MENTOR_MSG_FLAG_NOT_FOUND` (404), `MENTOR_MSG_FLAG_ALREADY_RESOLVED` (409), `MENTOR_MSG_DISABLED` (503). Blocked pairs get the existing blocking error.

## Telemetry (low cardinality)

`mentorship_messages_sent_total{outcome}`, `mentorship_messaging_denied_total{reason}`, `mentorship_messaging_rejected_total{reason}`, `mentorship_message_flags_total{source}`, `mentorship_message_flags_resolved_total{action}`, `mentorship_messaging_threads_closed_total{reason}`, `mentorship_messaging_purged_messages_total`, `mentorship_messaging_purge_skipped_total{reason}`, `mentorship_messaging_hook_errors_total{hook}`, `mentorship_messaging_sweep_errors_total`. Events (ids and lengths only): `mentorship.messaging.message_sent`, `.moderator_read`, `.flag_resolved`.

## Dependencies

- `MatchProposal` and `MentorshipEngagement` (source of truth for membership and state).
- `WorkerUpload` (scan status, owner, type, size) for attachments.
- `MentorshipBlockingService` (blocked pairs cannot send; they can still read history).
- Global `JwtAuthGuard` (authentication). The user's `role` claim (a single string) drives moderator access.

## Privacy boundaries

Content is visible to the two participants and, when flagged, to moderators. It is purged after retention. It is absent from logs, metrics and error bodies. Moderator reads are recorded as an event with ids and counts only.

## Rollout

1. Deploy with `MENTORSHIP_MESSAGING_ENABLED=false` if the frontend is not ready. Threads can still be opened.
2. Enable for internal accounts, then everyone. The kill switch can disable sending without losing history.
3. Indexes are created by Mongoose on boot. On a large cluster, build them ahead of time: unique `(threadId, seq)`, unique `(threadId, senderId, clientMessageId)`, unique `(messageId, reporterId)` on flags, unique `proposalId` on threads.
4. The sweeper runs in every instance. All its writes are conditional and idempotent, so multiple instances are safe.

## Known limits and follow-ups

- **Attachment download for the recipient.** The upload read path is owner-scoped. The recipient sees the attachment reference but cannot fetch the bytes until the worker module gains an authorized, thread-scoped read. This needs a worker change and is not done here.
- Thread `status` in list responses can lag until a request or the sweeper notices a closure. Writes always check the live state.
- Read receipts, typing indicators and push for new messages are out of scope. New-message notices would go through MENTOR-103 once a template exists.
- Moderator staff roles are `admin` and `moderator`. The `safety` staff role used by the safety center is not included, because the platform `Role` enum has no such value.

## Other ChainVerse repositories

The issue asks this section to name the matching MENTOR-101 work elsewhere. That work item is shared across the ChainVerse repositories, but the other repositories were not available while this was written, so their issue links are not listed here and should be added by whoever opens them. What a client of this backend can rely on: the endpoints above, the `seq` paging cursor, `clientMessageId` retries, tombstones for hidden messages, and the error codes.
