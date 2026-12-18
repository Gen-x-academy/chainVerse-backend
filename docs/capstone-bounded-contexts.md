# Capstone and Research Bounded Contexts (CAPSTONE-001)

This document defines the canonical domain boundary for capstone and research
work. The implementation contract is available in
`src/capstone/bounded-contexts/capstone-bounded-contexts.ts`.

## Context split

| Bounded context | Owns |
| --- | --- |
| `capstone` | Calls, projects, teams, milestones, reviews, funding and outputs |
| `research` | Calls, projects, teams, milestones, reviews, funding, outputs and publications |

The contexts share the same identity and value-object vocabulary but do not share
database aggregates or mutable lifecycle state. A project must declare exactly
one context. Cross-context references contain typed IDs and never embed a foreign
aggregate.

Publication is research-owned. A capstone output may become a research publication
only through an explicit research reference to `OutputId`; the research context
then owns the publication lifecycle.

## Canonical identifiers

Every aggregate is tenant-scoped and uses a stable, globally opaque identifier:

- `CallId`, `ProjectId`, `TeamId`, `MilestoneId`, `ReviewId`
- `FundingId`, `OutputId`, `PublicationId`
- `TenantId` and `UserId`

Canonical TypeScript identifiers use typed string prefixes such as
`project:<uuid>` and `publication:<uuid>`. IDs are immutable, never reused, and
never substituted with title, DOI, email or name fields.

## Ownership and invariants

### Call

A call is created by a context owner and is the admission window for projects.
It has `draft -> open -> closed` and may be `cancelled` while draft or open.
The close time must be later than the open time.

### Project

A project belongs to exactly one call, owner and team. Only users in the team
may be project owners. Lifecycle: `draft -> submitted -> approved -> active ->
paused/completed/archived`, with rejection and archive transitions as terminal
or return paths. Active work may be paused and resumed; completed and archived
projects cannot be reactivated.

### Team

A team belongs to exactly one project. It has one lead and at least one active
member in the `active` state. `forming -> active -> disbanded`. A disbanded team
cannot accept new members or milestones.

### Milestone

Milestones belong to one project and use contiguous positive sequence numbers.
Lifecycle: `planned -> in_progress -> submitted -> accepted/rejected`.
Rejected work returns to in-progress for revision. Funding or completion claims
cannot precede accepted milestones.

### Review

A review belongs to exactly one project and, for milestone review, exactly one
milestone. Lifecycle: `assigned -> in_progress -> submitted -> accepted/
revision_requested/cancelled`. A reviewer cannot review their own project.

### Funding

Funding belongs to a project and may reference a milestone. Amounts use integer
minor units and a required ISO-style currency code. Lifecycle:
`planned -> reserved -> released -> reconciled`, with cancellation allowed before
reconciliation. Reconciliation is terminal. Release totals must not exceed the
reserved or approved budget.

### Output

An output belongs to a project and may optionally belong to a milestone.
Lifecycle: `draft -> submitted -> accepted -> published -> withdrawn`. It has
an immutable content hash. A publication can reference only an accepted or
published output.

### Publication

Publications are research-owned and belong to a project plus output. Lifecycle:
`draft -> submitted -> approved -> published -> retracted`. DOI and publish time
are immutable once publication is complete. Submission outside the research
context is invalid.

## Tenant boundary

Every operation verifies the tenant of every aggregate it reads or changes.
Cross-tenant references and team, project, funding or review mismatches are
denied. The JWT tenant claim should become authoritative when available; the
tenant ID remains part of every route and aggregate key until then.

## State-machine rule

All lifecycle mutations use the transition maps in the domain module. Unknown
states and transitions throw `CAPSTONE_BOUNDARY_INVALID_TRANSITION`. Entity
invariants are enforced before mutation and the ID of an aggregate is never
changeable.
