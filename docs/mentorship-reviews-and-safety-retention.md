# Mentorship Reviews and Safety Retention

This change covers MENTOR-092, MENTOR-093, MENTOR-094, and student-cart DTO validation (#1398).

## Verified mentor reviews (MENTOR-093)

- `POST /mentorship/reviews` creates a structured review (rating, dimensions, optional comment) for an engagement.
- One active review per engagement/reviewer is enforced by a unique index.
- Edits retain prior values in `editHistory`; hidden reviews cannot be edited.
- Private feedback is not exposed by the public listing endpoint.

## Mentor responses (MENTOR-094)

- `POST /mentorship/reviews/:id/response` allows the reviewed mentor to post one policy-compliant public response.
- Ownership is enforced (only the reviewed mentor).
- `POST /mentorship/reviews/:id/moderation-request` records a moderation request without silently altering scores.

## Safety retention and legal hold (MENTOR-092)

- Category-specific retention windows are defined for reports, evidence, messages, and recordings.
- `POST /mentorship/safety-retention/holds` applies an idempotent legal hold; holds block deletion/anonymization.
- `PATCH /mentorship/safety-retention/holds/:id/release` releases a hold with an auditable reason.
- Access is deny-by-default (ADMIN/MODERATOR only).

## Privacy / rollout

- Review responses must not include private case/session details; moderation can hide abusive content.
- Retention jobs should call `assertNotOnHold` before delete/anonymize operations and emit telemetry for expired-record processing.
- Integrate review eligibility with verified completed engagement records before production rollout.
