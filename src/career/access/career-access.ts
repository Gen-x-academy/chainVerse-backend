/**
 * Career role and permission matrix (CAREER-002).
 *
 * Executable source of truth for least-privilege Career Launchpad /
 * Talent Marketplace authorization. This is a capability ceiling, not a
 * replacement for authentication: callers must still authenticate the
 * actor, load the resource, and pass its tenant / owner / assignment /
 * version context to {@link authorizeCareerAction}. Anything unknown —
 * role, permission, actor, or required context — is denied.
 *
 * Private payloads (resumes, application answers, identity evidence,
 * accommodations, interview notes, financial documents) must never be
 * passed to logs, public events, ranking inputs, or audit metadata.
 * Use {@link redactCareerPrivatePayload} and
 * {@link sanitizeCareerRankingInputs} at those boundaries.
 */

export const CAREER_PERMISSION_MATRIX_VERSION = 2;

export const CAREER_ROLES = Object.freeze([
  'student',
  'alumni',
  'career-coach',
  'recruiter',
  'hiring-manager',
  'interviewer',
  'employer',
  'moderator',
  'finance-staff',
  'administrator',
] as const);

export type CareerRole = (typeof CAREER_ROLES)[number];

export const CAREER_PERMISSIONS = Object.freeze([
  'profile:read',
  'profile:update',
  'profile:publish',
  'application:create',
  'application:read',
  'application:withdraw',
  'reference:request',
  'application:review',
  'application:decide',
  'job:create',
  'job:read',
  'job:update',
  'job:publish',
  'job:archive',
  'candidate:search',
  'candidate:rank',
  'interview:schedule',
  'interview:read',
  'interview:score',
  'offer:create',
  'offer:approve',
  'coaching:read',
  'coaching:write',
  'employer:manage',
  'employer:verify',
  'moderation:read',
  'moderation:act',
  'finance:read',
  'finance:approve',
  'finance:release',
  'taxonomy:manage',
  'role:assign',
  'audit:read',
  'report:read',
] as const);

export type CareerPermission = (typeof CAREER_PERMISSIONS)[number];

/**
 * How far a grant reaches:
 * - `own`: only resources the actor owns.
 * - `assigned`: only resources the actor is explicitly assigned to
 *   (coaching caseload, interview panel, moderation queue item).
 * - `tenant`: only resources inside the actor's organization tenant.
 * - `platform`: platform-wide, for the named function only.
 * - `public`: published, public-safe resources.
 */
export const CAREER_PERMISSION_SCOPES = Object.freeze([
  'own',
  'assigned',
  'tenant',
  'platform',
  'public',
] as const);

export type CareerPermissionScope = (typeof CAREER_PERMISSION_SCOPES)[number];

export interface CareerGrant {
  readonly permission: CareerPermission;
  readonly scope: CareerPermissionScope;
}

const grant = (
  permission: CareerPermission,
  scope: CareerPermissionScope,
): CareerGrant => Object.freeze({ permission, scope });

const candidateGrants: readonly CareerGrant[] = Object.freeze([
  grant('profile:read', 'own'),
  grant('profile:update', 'own'),
  grant('profile:publish', 'own'),
  grant('application:create', 'own'),
  grant('application:read', 'own'),
  grant('application:withdraw', 'own'),
  grant('reference:request', 'own'),
  grant('job:read', 'public'),
  grant('interview:read', 'own'),
  grant('coaching:read', 'own'),
  grant('report:read', 'own'),
]);

/**
 * Least-privilege grants per role. Absence means denied — including for
 * administrators, who deliberately cannot decide applications, rank
 * candidates, score interviews, or approve/release finance actions.
 */
export const CAREER_PERMISSION_MATRIX: Readonly<
  Record<CareerRole, readonly CareerGrant[]>
> = Object.freeze({
  student: candidateGrants,
  alumni: Object.freeze([
    ...candidateGrants,
    grant('coaching:read', 'assigned'),
    grant('coaching:write', 'assigned'),
  ]),
  'career-coach': Object.freeze([
    grant('profile:read', 'assigned'),
    grant('application:read', 'assigned'),
    grant('job:read', 'public'),
    grant('interview:read', 'assigned'),
    grant('coaching:read', 'assigned'),
    grant('coaching:write', 'assigned'),
    grant('report:read', 'assigned'),
  ]),
  recruiter: Object.freeze([
    grant('profile:read', 'tenant'),
    grant('application:read', 'tenant'),
    grant('application:review', 'tenant'),
    grant('job:create', 'tenant'),
    grant('job:read', 'public'),
    grant('job:update', 'tenant'),
    grant('candidate:search', 'tenant'),
    grant('candidate:rank', 'tenant'),
    grant('interview:schedule', 'tenant'),
    grant('interview:read', 'tenant'),
    grant('offer:create', 'tenant'),
    grant('report:read', 'tenant'),
  ]),
  'hiring-manager': Object.freeze([
    grant('profile:read', 'tenant'),
    grant('application:read', 'tenant'),
    grant('application:review', 'tenant'),
    grant('application:decide', 'tenant'),
    grant('job:read', 'public'),
    grant('job:update', 'tenant'),
    grant('job:publish', 'tenant'),
    grant('job:archive', 'tenant'),
    grant('candidate:search', 'tenant'),
    grant('candidate:rank', 'tenant'),
    grant('interview:schedule', 'tenant'),
    grant('interview:read', 'tenant'),
    grant('interview:score', 'tenant'),
    grant('offer:create', 'tenant'),
    grant('offer:approve', 'tenant'),
    grant('report:read', 'tenant'),
  ]),
  interviewer: Object.freeze([
    grant('profile:read', 'assigned'),
    grant('application:read', 'assigned'),
    grant('job:read', 'public'),
    grant('interview:read', 'assigned'),
    grant('interview:score', 'assigned'),
  ]),
  employer: Object.freeze([
    grant('job:create', 'tenant'),
    grant('job:read', 'public'),
    grant('job:update', 'tenant'),
    grant('job:publish', 'tenant'),
    grant('job:archive', 'tenant'),
    grant('application:read', 'tenant'),
    grant('employer:manage', 'tenant'),
    grant('finance:read', 'tenant'),
    grant('report:read', 'tenant'),
  ]),
  moderator: Object.freeze([
    grant('profile:read', 'platform'),
    grant('application:read', 'platform'),
    grant('job:read', 'public'),
    grant('moderation:read', 'platform'),
    grant('moderation:act', 'platform'),
    grant('audit:read', 'platform'),
  ]),
  'finance-staff': Object.freeze([
    grant('finance:read', 'platform'),
    grant('finance:approve', 'platform'),
    grant('finance:release', 'platform'),
    grant('audit:read', 'platform'),
    grant('report:read', 'platform'),
  ]),
  administrator: Object.freeze([
    grant('profile:read', 'platform'),
    grant('job:read', 'public'),
    grant('employer:verify', 'platform'),
    grant('moderation:read', 'platform'),
    grant('taxonomy:manage', 'platform'),
    grant('role:assign', 'platform'),
    grant('audit:read', 'platform'),
    grant('report:read', 'platform'),
  ]),
});

export const CAREER_ACCESS_ERRORS = {
  ROLE_INVALID: 'CAREER_ROLE_INVALID',
  PERMISSION_INVALID: 'CAREER_PERMISSION_INVALID',
  PERMISSION_DENIED: 'CAREER_PERMISSION_DENIED',
  ACTOR_REQUIRED: 'CAREER_ACTOR_REQUIRED',
  CONTEXT_REQUIRED: 'CAREER_CONTEXT_REQUIRED',
  TENANT_MISMATCH: 'CAREER_TENANT_MISMATCH',
  NOT_OWNER: 'CAREER_NOT_OWNER',
  NOT_ASSIGNED: 'CAREER_NOT_ASSIGNED',
  SELF_ACTION_DENIED: 'CAREER_SELF_ACTION_DENIED',
  STALE_VERSION: 'CAREER_STALE_VERSION',
  INVALID_TRANSITION: 'CAREER_INVALID_TRANSITION',
  REASON_REQUIRED: 'CAREER_REASON_REQUIRED',
} as const;

export type CareerAccessErrorCode =
  (typeof CAREER_ACCESS_ERRORS)[keyof typeof CAREER_ACCESS_ERRORS];

export function isCareerRole(value: unknown): value is CareerRole {
  return (
    typeof value === 'string' &&
    (CAREER_ROLES as readonly string[]).includes(value)
  );
}

export function isCareerPermission(value: unknown): value is CareerPermission {
  return (
    typeof value === 'string' &&
    (CAREER_PERMISSIONS as readonly string[]).includes(value)
  );
}

/**
 * Map a platform role (src/common/enums/role.enum.ts) to a career role.
 * Returns null for roles with no career capability (tutor, librarian,
 * unknown) so callers deny by default instead of guessing.
 */
export function mapPlatformRoleToCareerRole(
  platformRole: unknown,
): CareerRole | null {
  switch (platformRole) {
    case 'admin':
      return 'administrator';
    case 'moderator':
      return 'moderator';
    case 'student':
      return 'student';
    default:
      return isCareerRole(platformRole) ? platformRole : null;
  }
}

function requireRole(role: unknown): CareerRole {
  if (!isCareerRole(role)) {
    throw new Error(CAREER_ACCESS_ERRORS.ROLE_INVALID);
  }
  return role;
}

function requirePermission(permission: unknown): CareerPermission {
  if (!isCareerPermission(permission)) {
    throw new Error(CAREER_ACCESS_ERRORS.PERMISSION_INVALID);
  }
  return permission;
}

export function getCareerGrants(role: unknown): readonly CareerGrant[] {
  return CAREER_PERMISSION_MATRIX[requireRole(role)];
}

export function getCareerPermissions(
  role: unknown,
): readonly CareerPermission[] {
  return Object.freeze([
    ...new Set(getCareerGrants(role).map((entry) => entry.permission)),
  ]);
}

/** Capability-ceiling check only; use authorizeCareerAction for resources. */
export function hasCareerPermission(
  role: unknown,
  permission: unknown,
): boolean {
  const validRole = requireRole(role);
  const validPermission = requirePermission(permission);
  return CAREER_PERMISSION_MATRIX[validRole].some(
    (entry) => entry.permission === validPermission,
  );
}

export interface CareerAuthorizationContext {
  role: unknown;
  permission: unknown;
  actorId?: unknown;
  /** Tenant the actor is acting inside (organization id). */
  tenantId?: unknown;
  /** Tenant that owns the resource, when tenant-scoped. */
  resourceTenantId?: unknown;
  /** Owner of the resource (candidate / creator), when applicable. */
  ownerId?: unknown;
  /** Users explicitly assigned to the resource. */
  assignedUserIds?: readonly unknown[];
  /** Version the caller based its decision on (optimistic concurrency). */
  expectedVersion?: unknown;
  /** Current persisted version of the resource. */
  resourceVersion?: unknown;
}

export interface CareerAuthorizationDecision {
  readonly allowed: boolean;
  readonly code: CareerAccessErrorCode | 'CAREER_PERMISSION_GRANTED';
  readonly role: CareerRole | null;
  readonly permission: CareerPermission | null;
  readonly scope: CareerPermissionScope | null;
  readonly matrixVersion: number;
}

const SELF_ACTION_PERMISSIONS: ReadonlySet<CareerPermission> = new Set([
  'application:decide',
  'interview:score',
  'offer:approve',
  'finance:approve',
  'finance:release',
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function decision(
  allowed: boolean,
  code: CareerAuthorizationDecision['code'],
  role: CareerRole | null,
  permission: CareerPermission | null,
  scope: CareerPermissionScope | null,
): CareerAuthorizationDecision {
  return Object.freeze({
    allowed,
    code,
    role,
    permission,
    scope,
    matrixVersion: CAREER_PERMISSION_MATRIX_VERSION,
  });
}

/**
 * Deny-by-default resource authorization. Never throws for bad input —
 * it returns a stable, actionable denial code the API layer can surface
 * (and log, without private payloads) verbatim.
 */
export function authorizeCareerAction(
  context: CareerAuthorizationContext,
): CareerAuthorizationDecision {
  if (!isCareerRole(context?.role)) {
    return decision(
      false,
      CAREER_ACCESS_ERRORS.ROLE_INVALID,
      null,
      isCareerPermission(context?.permission) ? context.permission : null,
      null,
    );
  }
  const role = context.role;
  if (!isCareerPermission(context.permission)) {
    return decision(
      false,
      CAREER_ACCESS_ERRORS.PERMISSION_INVALID,
      role,
      null,
      null,
    );
  }
  const permission = context.permission;

  if (!isNonEmptyString(context.actorId)) {
    return decision(
      false,
      CAREER_ACCESS_ERRORS.ACTOR_REQUIRED,
      role,
      permission,
      null,
    );
  }
  const actorId = context.actorId;

  // A caller that based its write on a version must not act on a newer
  // resource. Retries should reload and re-authorize, never force-write;
  // pair this with the idempotency module so a retry cannot duplicate.
  if (context.expectedVersion !== undefined) {
    if (
      typeof context.expectedVersion !== 'number' ||
      typeof context.resourceVersion !== 'number' ||
      context.expectedVersion !== context.resourceVersion
    ) {
      return decision(
        false,
        CAREER_ACCESS_ERRORS.STALE_VERSION,
        role,
        permission,
        null,
      );
    }
  }

  const matching = CAREER_PERMISSION_MATRIX[role].filter(
    (entry) => entry.permission === permission,
  );
  if (matching.length === 0) {
    return decision(
      false,
      CAREER_ACCESS_ERRORS.PERMISSION_DENIED,
      role,
      permission,
      null,
    );
  }

  // Separation of duties: nobody decides, scores, approves, or releases
  // their own application, interview, offer, or finance claim — whatever
  // role they also hold. The resource owner is required context here:
  // without it self-action cannot be ruled out, so deny rather than
  // trust the caller remembered to check.
  if (SELF_ACTION_PERMISSIONS.has(permission)) {
    if (!isNonEmptyString(context.ownerId)) {
      return decision(
        false,
        CAREER_ACCESS_ERRORS.CONTEXT_REQUIRED,
        role,
        permission,
        matching[0].scope,
      );
    }
    if (context.ownerId === actorId) {
      return decision(
        false,
        CAREER_ACCESS_ERRORS.SELF_ACTION_DENIED,
        role,
        permission,
        matching[0].scope,
      );
    }
  }

  let firstDenial: CareerAuthorizationDecision | null = null;
  for (const entry of matching) {
    const denied = checkScope(entry.scope, context, actorId);
    if (!denied) {
      return decision(
        true,
        'CAREER_PERMISSION_GRANTED',
        role,
        permission,
        entry.scope,
      );
    }
    firstDenial ??= decision(false, denied, role, permission, entry.scope);
  }
  return firstDenial as CareerAuthorizationDecision;
}

function checkScope(
  scope: CareerPermissionScope,
  context: CareerAuthorizationContext,
  actorId: string,
): CareerAccessErrorCode | null {
  switch (scope) {
    case 'public':
    case 'platform':
      return null;
    case 'own':
      if (!isNonEmptyString(context.ownerId)) {
        return CAREER_ACCESS_ERRORS.CONTEXT_REQUIRED;
      }
      return context.ownerId === actorId
        ? null
        : CAREER_ACCESS_ERRORS.NOT_OWNER;
    case 'assigned': {
      if (!Array.isArray(context.assignedUserIds)) {
        return CAREER_ACCESS_ERRORS.CONTEXT_REQUIRED;
      }
      return context.assignedUserIds.includes(actorId)
        ? null
        : CAREER_ACCESS_ERRORS.NOT_ASSIGNED;
    }
    case 'tenant':
      if (
        !isNonEmptyString(context.tenantId) ||
        !isNonEmptyString(context.resourceTenantId)
      ) {
        return CAREER_ACCESS_ERRORS.CONTEXT_REQUIRED;
      }
      return context.tenantId === context.resourceTenantId
        ? null
        : CAREER_ACCESS_ERRORS.TENANT_MISMATCH;
  }
}

/** Throwing variant for service code, mirroring assertCapstonePermission. */
export function assertCareerPermission(
  context: CareerAuthorizationContext,
): CareerAuthorizationDecision {
  const result = authorizeCareerAction(context);
  if (!result.allowed) {
    throw new Error(result.code);
  }
  return result;
}

/**
 * Role-assignment lifecycle. Assignments are invited, activated, may be
 * suspended and reactivated, and end revoked or expired. Revoked and
 * expired are terminal — a new assignment must be created, so history
 * (actor, reason, time, version) is never rewritten.
 */
export const CAREER_ROLE_ASSIGNMENT_STATES = Object.freeze([
  'invited',
  'active',
  'suspended',
  'revoked',
  'expired',
] as const);

export type CareerRoleAssignmentState =
  (typeof CAREER_ROLE_ASSIGNMENT_STATES)[number];

export const CAREER_ROLE_ASSIGNMENT_TRANSITIONS: Readonly<
  Record<CareerRoleAssignmentState, readonly CareerRoleAssignmentState[]>
> = Object.freeze({
  invited: Object.freeze(['active', 'revoked', 'expired'] as const),
  active: Object.freeze(['suspended', 'revoked', 'expired'] as const),
  suspended: Object.freeze(['active', 'revoked', 'expired'] as const),
  revoked: Object.freeze([] as const),
  expired: Object.freeze([] as const),
});

export function assertCareerRoleAssignmentTransition(input: {
  from: unknown;
  to: unknown;
  expectedVersion?: unknown;
  currentVersion?: unknown;
}): void {
  const states = CAREER_ROLE_ASSIGNMENT_STATES as readonly string[];
  if (
    typeof input?.from !== 'string' ||
    typeof input?.to !== 'string' ||
    !states.includes(input.from) ||
    !states.includes(input.to)
  ) {
    throw new Error(CAREER_ACCESS_ERRORS.INVALID_TRANSITION);
  }
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== input.currentVersion
  ) {
    throw new Error(CAREER_ACCESS_ERRORS.STALE_VERSION);
  }
  const allowed =
    CAREER_ROLE_ASSIGNMENT_TRANSITIONS[input.from as CareerRoleAssignmentState];
  if (!allowed.includes(input.to as CareerRoleAssignmentState)) {
    throw new Error(CAREER_ACCESS_ERRORS.INVALID_TRANSITION);
  }
}

/**
 * Attributes that must never feed candidate ranking or screening.
 * Matching is case-insensitive and recursive over plain objects/arrays.
 */
export const CAREER_PROTECTED_ATTRIBUTES = Object.freeze([
  'age',
  'dateofbirth',
  'dob',
  'birthdate',
  'gender',
  'sex',
  'race',
  'ethnicity',
  'nationality',
  'citizenship',
  'religion',
  'disability',
  'accommodation',
  'accommodations',
  'healthstatus',
  'maritalstatus',
  'familystatus',
  'pregnancy',
  'sexualorientation',
  'politicalaffiliation',
  'veteranstatus',
  'geneticinformation',
  'criminalrecord',
] as const);

const PROTECTED_ATTRIBUTE_SET: ReadonlySet<string> = new Set(
  CAREER_PROTECTED_ATTRIBUTES,
);

function normalizeKey(key: string): string {
  // NFKD folds full-width and accented spellings (ｇｅｎｄｅｒ, géndér)
  // onto their ASCII form so variant keys cannot slip past the lists.
  return key
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const UNSAFE_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function stripKeys(
  value: unknown,
  blocked: ReadonlySet<string>,
  removed: Set<string>,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (seen.has(value)) {
    // Circular reference: drop it instead of recursing until the
    // stack blows — a log/ranking payload must never crash the caller.
    return undefined;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => stripKeys(entry, blocked, removed, seen));
  }
  if (value instanceof Map) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of value.entries()) {
      if (typeof key !== 'string' || UNSAFE_KEYS.has(key)) {
        continue;
      }
      if (blocked.has(normalizeKey(key))) {
        removed.add(key);
        continue;
      }
      result[key] = stripKeys(entry, blocked, removed, seen);
    }
    return result;
  }
  if (value instanceof Set) {
    return [...value].map((entry) => stripKeys(entry, blocked, removed, seen));
  }
  // Plain objects and class instances alike: copy own enumerable
  // entries, dropping blocked keys. Returning a class instance as-is
  // would leak its protected/private fields untouched.
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key)) {
      continue;
    }
    if (blocked.has(normalizeKey(key))) {
      removed.add(key);
      continue;
    }
    let entry: unknown;
    try {
      entry = (value as Record<string, unknown>)[key];
    } catch {
      continue; // a throwing getter fails closed: drop the key
    }
    result[key] = stripKeys(entry, blocked, removed, seen);
  }
  return result;
}

/**
 * Remove protected attributes before ranking/screening and report which
 * keys were dropped, so callers can audit the exclusion without ever
 * persisting the values.
 */
export function sanitizeCareerRankingInputs<T>(input: T): {
  inputs: T;
  removedAttributes: readonly string[];
} {
  const removed = new Set<string>();
  const inputs = stripKeys(input, PROTECTED_ATTRIBUTE_SET, removed) as T;
  return Object.freeze({
    inputs,
    removedAttributes: Object.freeze([...removed].sort()),
  });
}

/** Keys whose values must never enter logs or public events. */
export const CAREER_PRIVATE_PAYLOAD_KEYS = Object.freeze([
  'resume',
  'resumetext',
  'resumeurl',
  'resumefile',
  'coverletter',
  'applicationanswers',
  'answers',
  'answer',
  'identityevidence',
  'identitydocument',
  'identitydocuments',
  'passport',
  'passportnumber',
  'ssn',
  'nin',
  'accommodation',
  'accommodations',
  'interviewnote',
  'interviewnotes',
  'financialdocument',
  'financialdocuments',
  'bankdetails',
  'salary',
  'compensation',
  'medicalrecords',
  'diagnosis',
  'email',
  'phone',
  'phonenumber',
  'password',
  'token',
  'authtoken',
  'accesstoken',
  'refreshtoken',
  'apikey',
  'privatekey',
  'secret',
] as const);

const PRIVATE_PAYLOAD_KEY_SET: ReadonlySet<string> = new Set(
  CAREER_PRIVATE_PAYLOAD_KEYS,
);

/** Deep-copy a payload with private keys removed, for logs/events. */
export function redactCareerPrivatePayload<T>(payload: T): T {
  return stripKeys(payload, PRIVATE_PAYLOAD_KEY_SET, new Set()) as T;
}

export interface CareerAuditMetadata {
  readonly actorId: string;
  readonly role: CareerRole;
  readonly permission: CareerPermission;
  readonly allowed: boolean;
  readonly code: CareerAuthorizationDecision['code'];
  readonly scope: CareerPermissionScope | null;
  readonly reason: string;
  readonly at: string;
  readonly matrixVersion: number;
}

/**
 * Build the audit record for a state-changing career action: actor,
 * reason, time, and matrix version — and nothing private. `at` is
 * injected so tests and retries stay deterministic.
 */
export function buildCareerAuditMetadata(input: {
  actorId: unknown;
  decision: CareerAuthorizationDecision;
  reason: unknown;
  at: Date;
}): CareerAuditMetadata {
  if (!isNonEmptyString(input?.actorId)) {
    throw new Error(CAREER_ACCESS_ERRORS.ACTOR_REQUIRED);
  }
  if (!isNonEmptyString(input.reason)) {
    throw new Error(CAREER_ACCESS_ERRORS.REASON_REQUIRED);
  }
  if (
    !input.decision ||
    input.decision.role === null ||
    input.decision.permission === null
  ) {
    throw new Error(CAREER_ACCESS_ERRORS.PERMISSION_DENIED);
  }
  if (!(input.at instanceof Date) || Number.isNaN(input.at.getTime())) {
    throw new Error(CAREER_ACCESS_ERRORS.CONTEXT_REQUIRED);
  }
  return Object.freeze({
    actorId: input.actorId,
    role: input.decision.role,
    permission: input.decision.permission,
    allowed: input.decision.allowed,
    code: input.decision.code,
    scope: input.decision.scope,
    reason: input.reason.trim(),
    at: input.at.toISOString(),
    matrixVersion: CAREER_PERMISSION_MATRIX_VERSION,
  });
}
