# Mentorship tenant-isolation verification (MENTOR-113)

The focused regression suite is
`src/mentorship/tenant-isolation.spec.ts`. It seeds records from two
organizations and verifies the currently implemented query boundaries:

- Organization-filtered program discovery passes the requested
  `organizationId` into the repository query and excludes other organizations.
- Facilitator listings filter by the requested `programId`; the returned
  facilitator records preserve their stored organization identifier.
- Organization membership enforcement is separately covered by
  `src/common/guards/organization-roles.guard.spec.ts`, including requests where
  a member of one organization targets another organization's resource.

Run the focused checks with:

```bash
npx jest --runTestsByPath \
  src/mentorship/tenant-isolation.spec.ts \
  src/common/guards/organization-roles.guard.spec.ts \
  --runInBand
```

## Coverage limits found during verification

This is a verification suite for existing scoping, not a claim that every
mentorship collection is tenant-isolated. Most mentorship records do not carry
`organizationId` or `tenantId`, and their services do not accept an organization
scope. The following resource areas therefore cannot currently be verified as
organization-isolated by this suite:

| Resource | Current scope | Tenant-isolation status |
| --- | --- | --- |
| Organization memberships | `organizationId` + `userId` in `OrganizationRolesGuard` | Covered by the existing guard suite |
| Program discovery | Optional `organizationId` filter | Covered for filtered discovery; unfiltered discovery is intentionally public |
| Facilitator assignments | `programId`, plus copied `organizationId` | Covered for program-scoped listing; organization membership is not checked by the service itself |
| Profiles | `userId` + participant kind | No organization scope |
| Applications | `programId` and participant/reviewer access | No organization scope in the application schema |
| Agreements | `programId`, mentor and mentee IDs | No organization scope |
| Sessions | `agreementId`, mentor and mentee IDs | No organization scope |
| Payments, refunds and escrow | Payment/workflow-specific identifiers | No shared organization scope |
| Reports and analytics | Program/cohort filters; analytics routes use platform roles | No organization membership check tying the requested program to the caller |

Before extending the passing suite to these resource areas, their services need
an authenticated organization context and tenant-aware persistence/query
filters. Until then, treat the rows above as explicit coverage gaps rather than
proof that those resources are isolated.
