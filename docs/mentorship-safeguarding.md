# Mentorship Safeguarding

This change covers MENTOR-086, MENTOR-087, MENTOR-088, and session DTO validation (#1390).

## Reporting conduct concerns (MENTOR-086)

- `POST /mentorship/safeguarding/reports` accepts categorized reports with severity/urgency, description, and evidence references.
- The endpoint returns a non-sensitive receipt (case number/status/severity) and does not expose internal assignment data.
- Evidence is stored as references only.

## Triage (MENTOR-087)

- `PATCH /mentorship/safeguarding/cases/:caseNumber/triage` assigns a case, records triage notes, and transitions status.
- Access is restricted to ADMIN/MODERATOR roles; case reads are also restricted.

## Protective measures (MENTOR-088)

- `PATCH /mentorship/safeguarding/cases/:caseNumber/protective-measures` records scoped protective measures with optional expiry and audit metadata.
- Measures are additive and auditable; application requires an authorized moderator/admin identity.

## Privacy / rollout

- Deny-by-default role guards protect all safeguarding endpoints.
- Do not log raw evidence content; store references and policy-level notes.
- Rollout should integrate measure enforcement across discovery/messaging/booking/payout entry points and add escalation timers/alerts for overdue high-risk cases.
