# Capstone role and permission matrix (CAPSTONE-002)

This matrix defines the least-privilege capabilities available to capstone and
research-project roles. The executable source of truth is
`src/capstone/access/capstone-access.ts`; use `assertCapstonePermission` in
service operations before performing an action.

| Capability | Student | Tutor | Supervisor | Reviewer | Sponsor | Organization staff | Ethics officer | Finance staff | Administrator |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create a project | — | — | — | — | — | Yes | — | — | Yes |
| Read project data | Yes | Yes | Yes | Yes | Yes, sanitized | Yes | Yes, minimum necessary | Yes, financial context only | Yes, metadata |
| Update or archive project | — | — | Update | — | — | Yes | — | — | Yes |
| Manage project membership | — | — | — | — | — | Yes | — | — | Yes |
| Submit or review proposals | Submit | Read | Read | Read, review assigned | — | Read | — | — | Read |
| Assign proposal reviewers | — | — | — | — | — | Yes | — | — | Yes |
| Read milestones | Yes | Yes | Yes | Yes | Yes | Yes | — | Yes | Yes |
| Manage or review milestones | — | — | Manage, review | — | — | Manage | — | — | Manage |
| Submit or read deliverables | Submit, read own | Read | Read | Read assigned | — | — | — | — | — |
| Review deliverables | — | — | Yes | Yes, assigned | — | — | — | — | — |
| Read or write discussions | Yes | Yes | Yes | — | — | — | — | — | — |
| Submit ethics materials | Yes | — | — | — | — | — | — | — | — |
| Read or decide ethics reviews | — | — | Read | — | — | — | Read, decide | — | — |
| Read finance or reports | Own submissions | — | — | — | Read project-level finance and reports | Reports | — | Read finance | Reports |
| Submit expenses | Yes | — | — | — | — | — | — | — | — |
| Approve expenses or release payments | — | — | — | — | — | — | — | Yes | — |
| Read audit metadata | — | — | — | — | — | Yes | Ethics scope | Finance scope | Yes |

`—` means the role has no capability. An administrator is not implicitly
authorized to review ethics submissions, approve expenses, release payments,
or view unredacted research data. Sponsors receive project-level, sanitized
information only. Reviewers see only work assigned to them; the project
applicant/submitter cannot review their own work.

## Enforcement requirements

- These role grants are a capability ceiling, not resource-level authorization.
  Every operation must also check tenant, project membership, active assignment,
  ownership, resource state, and data visibility as applicable. Deny missing or
  unknown identities, roles, permissions, and memberships.
- Project and research records must be filtered to the caller’s authorized
  audience; do not rely on hiding fields in the client.
- Ethics decisions must remain independent of project supervision and
  administration. Financial approval and payment release must be performed by
  distinct authorized users; a user must not approve or release their own claim.
- Keep review decisions, ethics records, financial records, and audit views
  scoped to their assigned function. Audit access does not grant access to the
  underlying research or financial payload.
- The permission helper is not a Nest guard and does not replace JWT
  authentication, tenant guards, or resource ownership checks. Wire it into
  service/controller paths as those endpoints are added.

## TypeScript usage

```ts
assertCapstonePermission(actorRole, 'proposal:review');
```

Denied actions throw `CAPSTONE_PERMISSION_DENIED`; unknown roles and
permissions throw `CAPSTONE_ROLE_INVALID` and `CAPSTONE_PERMISSION_INVALID`.
