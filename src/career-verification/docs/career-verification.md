# Career Verification, Visibility & Readiness (CAREER-015..018)

## Scope
- `CAREER-015` Employer organization verification (status, provider refs, expiry, review reason; no raw docs)
- `CAREER-016` Candidate identity/eligibility verification (consent + provider refs + policy outcome; minimal data)
- `CAREER-017` Career profile visibility controls (audience-specific per field)
- `CAREER-018` Explainable profile readiness indicator (deterministic checks only)

## APIs
- `POST /career/verification/submit` - submit candidate/employer verification request (auth required; candidate consent required).
- `POST /career/verification/:id/review` - admin review/transition verification.
- `GET /career/verification/me` - list own verification records.
- `GET /career/verification/:subjectType/:subjectId` - get verification status (owner/org member/admin).
- `GET /career/visibility/me` / `PUT /career/visibility/me` - manage own field visibility settings.
- `POST /career/readiness/calculate` - compute readiness score from supplied profile-completeness flags.

## Security/privacy
- Deny-by-default auth; candidate can only submit/read own verification; employer verification requires org owner/admin membership.
- Admin-only verification review transitions.
- Stores only provider/evidence references and policy outcomes, never raw identity documents.
- No protected attributes used in readiness scoring; explanation returned.

## Lifecycle/concurrency
- Verification transitions validated (`pending->verified/rejected`, `verified->expired/suspended`, etc.) with versioned optimistic updates.
- Visibility updates are versioned and audited.

## Rollout
- Additive collections: `career_verifications`, `career_visibility_settings`.
- Rollback by removing module import.
