export const CAPSTONE_ROLES = [
  'student',
  'tutor',
  'supervisor',
  'reviewer',
  'sponsor',
  'organization-staff',
  'ethics-officer',
  'finance-staff',
  'administrator',
] as const;

export type CapstoneRole = (typeof CAPSTONE_ROLES)[number];

export const CAPSTONE_PERMISSIONS = [
  'project:create',
  'project:read',
  'project:update',
  'project:archive',
  'project:manage-members',
  'proposal:submit',
  'proposal:read',
  'proposal:review',
  'proposal:assign-reviewers',
  'milestone:read',
  'milestone:manage',
  'milestone:review',
  'deliverable:submit',
  'deliverable:read',
  'deliverable:review',
  'discussion:read',
  'discussion:write',
  'ethics:submit',
  'ethics:read',
  'ethics:decide',
  'finance:read',
  'finance:submit-expense',
  'finance:approve-expense',
  'finance:release-payment',
  'report:read',
  'audit:read',
] as const;

export type CapstonePermission = (typeof CAPSTONE_PERMISSIONS)[number];

export const CAPSTONE_ACCESS_ERRORS = {
  ROLE_INVALID: 'CAPSTONE_ROLE_INVALID',
  PERMISSION_INVALID: 'CAPSTONE_PERMISSION_INVALID',
  PERMISSION_DENIED: 'CAPSTONE_PERMISSION_DENIED',
} as const;

export const CAPSTONE_PERMISSION_MATRIX: Record<
  CapstoneRole,
  readonly CapstonePermission[]
> = {
  student: [
    'project:read',
    'proposal:submit',
    'milestone:read',
    'deliverable:submit',
    'deliverable:read',
    'discussion:read',
    'discussion:write',
    'ethics:submit',
    'finance:submit-expense',
  ],
  tutor: [
    'project:read',
    'proposal:read',
    'milestone:read',
    'deliverable:read',
    'discussion:read',
    'discussion:write',
  ],
  supervisor: [
    'project:read',
    'project:update',
    'proposal:read',
    'milestone:read',
    'milestone:manage',
    'milestone:review',
    'deliverable:read',
    'deliverable:review',
    'discussion:read',
    'discussion:write',
    'ethics:read',
  ],
  reviewer: [
    'project:read',
    'proposal:read',
    'proposal:review',
    'milestone:read',
    'deliverable:read',
    'deliverable:review',
  ],
  sponsor: [
    'project:read',
    'milestone:read',
    'finance:read',
    'report:read',
  ],
  'organization-staff': [
    'project:create',
    'project:read',
    'project:update',
    'project:archive',
    'project:manage-members',
    'proposal:read',
    'proposal:assign-reviewers',
    'milestone:read',
    'milestone:manage',
    'report:read',
    'audit:read',
  ],
  'ethics-officer': [
    'project:read',
    'ethics:read',
    'ethics:decide',
    'audit:read',
  ],
  'finance-staff': [
    'project:read',
    'milestone:read',
    'finance:read',
    'finance:approve-expense',
    'finance:release-payment',
    'audit:read',
  ],
  administrator: [
    'project:create',
    'project:read',
    'project:update',
    'project:archive',
    'project:manage-members',
    'proposal:read',
    'proposal:assign-reviewers',
    'milestone:read',
    'milestone:manage',
    'report:read',
    'audit:read',
  ],
};

export function isCapstoneRole(value: unknown): value is CapstoneRole {
  return (
    typeof value === 'string' &&
    (CAPSTONE_ROLES as readonly string[]).includes(value)
  );
}

export function isCapstonePermission(
  value: unknown,
): value is CapstonePermission {
  return (
    typeof value === 'string' &&
    (CAPSTONE_PERMISSIONS as readonly string[]).includes(value)
  );
}

function requireRole(role: unknown): CapstoneRole {
  if (!isCapstoneRole(role)) {
    throw new Error(CAPSTONE_ACCESS_ERRORS.ROLE_INVALID);
  }
  return role;
}

function requirePermission(permission: unknown): CapstonePermission {
  if (!isCapstonePermission(permission)) {
    throw new Error(CAPSTONE_ACCESS_ERRORS.PERMISSION_INVALID);
  }
  return permission;
}

export function getCapstonePermissions(role: unknown): readonly CapstonePermission[] {
  return CAPSTONE_PERMISSION_MATRIX[requireRole(role)];
}

export function hasCapstonePermission(
  role: unknown,
  permission: unknown,
): boolean {
  const validRole = requireRole(role);
  const validPermission = requirePermission(permission);
  return CAPSTONE_PERMISSION_MATRIX[validRole].includes(validPermission);
}

export function assertCapstonePermission(
  role: unknown,
  permission: unknown,
): void {
  if (!hasCapstonePermission(role, permission)) {
    throw new Error(CAPSTONE_ACCESS_ERRORS.PERMISSION_DENIED);
  }
}
