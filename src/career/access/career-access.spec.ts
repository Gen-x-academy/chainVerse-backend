import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CAREER_ACCESS_ERRORS,
  CAREER_PERMISSION_MATRIX,
  CAREER_PERMISSION_MATRIX_VERSION,
  CAREER_ROLES,
  assertCareerPermission,
  assertCareerRoleAssignmentTransition,
  authorizeCareerAction,
  buildCareerAuditMetadata,
  getCareerPermissions,
  hasCareerPermission,
  isCareerRole,
  mapPlatformRoleToCareerRole,
  redactCareerPrivatePayload,
  sanitizeCareerRankingInputs,
} from './career-access';
import {
  CAREER_PERMISSION_KEY,
  CareerPermissionGuard,
} from './career-permission.guard';

// Deterministic fixtures: fixed ids, tenants, versions, and clock.
const TENANT_A = 'org-a';
const TENANT_B = 'org-b';
const STUDENT = 'user-student-1';
const COACH = 'user-coach-1';
const RECRUITER = 'user-recruiter-1';
const NOW = new Date('2026-12-20T09:15:00.000Z');

describe('career access matrix (CAREER-002)', () => {
  it('defines each requested role explicitly with no duplicate grants', () => {
    expect(CAREER_ROLES).toEqual([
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
    ]);
    expect(Object.keys(CAREER_PERMISSION_MATRIX)).toHaveLength(10);
    for (const role of CAREER_ROLES) {
      const grants = CAREER_PERMISSION_MATRIX[role];
      expect(grants.length).toBeGreaterThan(0);
      const keys = grants.map((g) => `${g.permission}:${g.scope}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
    expect(isCareerRole('hiring-manager')).toBe(true);
    expect(isCareerRole('admin')).toBe(false);
    expect(Object.isFrozen(CAREER_PERMISSION_MATRIX)).toBe(true);
  });

  it('grants least-privilege capabilities per role', () => {
    expect(hasCareerPermission('student', 'application:create')).toBe(true);
    expect(hasCareerPermission('student', 'reference:request')).toBe(true);
    expect(hasCareerPermission('alumni', 'reference:request')).toBe(true);
    expect(hasCareerPermission('recruiter', 'reference:request')).toBe(false);
    expect(hasCareerPermission('administrator', 'reference:request')).toBe(false);
    expect(hasCareerPermission('moderator', 'reference:request')).toBe(false);
    expect(hasCareerPermission('student', 'application:decide')).toBe(false);
    expect(hasCareerPermission('career-coach', 'coaching:write')).toBe(true);
    expect(hasCareerPermission('career-coach', 'candidate:rank')).toBe(false);
    expect(hasCareerPermission('recruiter', 'candidate:rank')).toBe(true);
    expect(hasCareerPermission('recruiter', 'application:decide')).toBe(false);
    expect(hasCareerPermission('interviewer', 'interview:score')).toBe(true);
    expect(hasCareerPermission('interviewer', 'offer:approve')).toBe(false);
    expect(hasCareerPermission('finance-staff', 'finance:release')).toBe(true);
    expect(hasCareerPermission('finance-staff', 'profile:read')).toBe(false);
    expect(hasCareerPermission('moderator', 'moderation:act')).toBe(true);
    expect(hasCareerPermission('moderator', 'finance:approve')).toBe(false);
  });

  it('does not make administrators implicitly all-powerful', () => {
    expect(getCareerPermissions('administrator')).toContain('role:assign');
    for (const permission of [
      'application:decide',
      'candidate:rank',
      'interview:score',
      'offer:approve',
      'finance:approve',
      'finance:release',
      'profile:update',
    ] as const) {
      expect(hasCareerPermission('administrator', permission)).toBe(false);
    }
  });

  it('maps platform roles and denies unmapped ones by default', () => {
    expect(mapPlatformRoleToCareerRole('admin')).toBe('administrator');
    expect(mapPlatformRoleToCareerRole('moderator')).toBe('moderator');
    expect(mapPlatformRoleToCareerRole('student')).toBe('student');
    expect(mapPlatformRoleToCareerRole('recruiter')).toBe('recruiter');
    expect(mapPlatformRoleToCareerRole('tutor')).toBeNull();
    expect(mapPlatformRoleToCareerRole('librarian')).toBeNull();
    expect(mapPlatformRoleToCareerRole(undefined)).toBeNull();
    expect(mapPlatformRoleToCareerRole('superuser')).toBeNull();
  });

  it('rejects unknown roles and permissions with stable codes', () => {
    expect(() => getCareerPermissions('admin')).toThrow(
      CAREER_ACCESS_ERRORS.ROLE_INVALID,
    );
    expect(() => hasCareerPermission('student', 'job:delete')).toThrow(
      CAREER_ACCESS_ERRORS.PERMISSION_INVALID,
    );
    expect(
      authorizeCareerAction({
        role: 'superuser',
        permission: 'profile:read',
        actorId: STUDENT,
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_ROLE_INVALID' });
    expect(
      authorizeCareerAction({
        role: 'student',
        permission: 'profile:delete',
        actorId: STUDENT,
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_PERMISSION_INVALID' });
    expect(
      authorizeCareerAction({ role: 'student', permission: 'profile:read' }),
    ).toMatchObject({ allowed: false, code: 'CAREER_ACTOR_REQUIRED' });
  });

  it('enforces own-scope ownership', () => {
    expect(
      authorizeCareerAction({
        role: 'student',
        permission: 'application:withdraw',
        actorId: STUDENT,
        ownerId: STUDENT,
      }),
    ).toMatchObject({ allowed: true, scope: 'own' });
    expect(
      authorizeCareerAction({
        role: 'student',
        permission: 'application:withdraw',
        actorId: STUDENT,
        ownerId: 'user-student-2',
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_NOT_OWNER' });
    expect(
      authorizeCareerAction({
        role: 'student',
        permission: 'application:withdraw',
        actorId: STUDENT,
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_CONTEXT_REQUIRED' });
  });

  it('enforces assigned-scope caseloads and interview panels', () => {
    expect(
      authorizeCareerAction({
        role: 'career-coach',
        permission: 'coaching:write',
        actorId: COACH,
        assignedUserIds: [COACH],
      }).allowed,
    ).toBe(true);
    expect(
      authorizeCareerAction({
        role: 'career-coach',
        permission: 'coaching:write',
        actorId: COACH,
        assignedUserIds: ['user-coach-2'],
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_NOT_ASSIGNED' });
    expect(
      authorizeCareerAction({
        role: 'interviewer',
        permission: 'interview:score',
        actorId: 'user-interviewer-1',
        assignedUserIds: ['user-interviewer-1'],
        ownerId: STUDENT,
      }).allowed,
    ).toBe(true);
  });

  it('isolates tenants: cross-tenant access is denied', () => {
    const base = {
      role: 'recruiter',
      permission: 'application:review',
      actorId: RECRUITER,
    } as const;
    expect(
      authorizeCareerAction({
        ...base,
        tenantId: TENANT_A,
        resourceTenantId: TENANT_A,
      }),
    ).toMatchObject({ allowed: true, scope: 'tenant' });
    expect(
      authorizeCareerAction({
        ...base,
        tenantId: TENANT_A,
        resourceTenantId: TENANT_B,
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_TENANT_MISMATCH' });
    expect(
      authorizeCareerAction({ ...base, tenantId: TENANT_A }),
    ).toMatchObject({ allowed: false, code: 'CAREER_CONTEXT_REQUIRED' });
  });

  it('denies self-decisions, self-scoring, and self-approval', () => {
    expect(
      authorizeCareerAction({
        role: 'hiring-manager',
        permission: 'application:decide',
        actorId: 'user-hm-1',
        tenantId: TENANT_A,
        resourceTenantId: TENANT_A,
        ownerId: 'user-hm-1',
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_SELF_ACTION_DENIED' });
    expect(
      authorizeCareerAction({
        role: 'finance-staff',
        permission: 'finance:release',
        actorId: 'user-finance-1',
        ownerId: 'user-finance-1',
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_SELF_ACTION_DENIED' });
  });

  it('denies self-action permissions when the resource owner is omitted', () => {
    // Without ownerId, self-action cannot be ruled out — deny, never
    // trust the caller remembered to check.
    for (const context of [
      {
        role: 'hiring-manager',
        permission: 'application:decide',
        actorId: 'user-hm-1',
        tenantId: TENANT_A,
        resourceTenantId: TENANT_A,
      },
      {
        role: 'finance-staff',
        permission: 'finance:release',
        actorId: 'user-finance-1',
      },
      {
        role: 'interviewer',
        permission: 'interview:score',
        actorId: 'user-interviewer-1',
        assignedUserIds: ['user-interviewer-1'],
      },
    ] as const) {
      expect(authorizeCareerAction(context)).toMatchObject({
        allowed: false,
        code: 'CAREER_CONTEXT_REQUIRED',
      });
    }
  });

  it('rejects stale versions so retries cannot force-write', () => {
    const base = {
      role: 'hiring-manager',
      permission: 'application:decide',
      actorId: 'user-hm-1',
      tenantId: TENANT_A,
      resourceTenantId: TENANT_A,
      ownerId: STUDENT,
    } as const;
    expect(
      authorizeCareerAction({
        ...base,
        expectedVersion: 3,
        resourceVersion: 3,
      }).allowed,
    ).toBe(true);
    expect(
      authorizeCareerAction({
        ...base,
        expectedVersion: 3,
        resourceVersion: 4,
      }),
    ).toMatchObject({ allowed: false, code: 'CAREER_STALE_VERSION' });
    expect(
      authorizeCareerAction({ ...base, expectedVersion: 3 }),
    ).toMatchObject({ allowed: false, code: 'CAREER_STALE_VERSION' });
  });

  it('assertCareerPermission throws the stable denial code', () => {
    expect(() =>
      assertCareerPermission({
        role: 'student',
        permission: 'finance:release',
        actorId: STUDENT,
      }),
    ).toThrow(CAREER_ACCESS_ERRORS.PERMISSION_DENIED);
    expect(
      assertCareerPermission({
        role: 'employer',
        permission: 'job:publish',
        actorId: 'user-employer-1',
        tenantId: TENANT_A,
        resourceTenantId: TENANT_A,
      }).matrixVersion,
    ).toBe(CAREER_PERMISSION_MATRIX_VERSION);
  });

  it('validates the role-assignment lifecycle', () => {
    expect(() =>
      assertCareerRoleAssignmentTransition({ from: 'invited', to: 'active' }),
    ).not.toThrow();
    expect(() =>
      assertCareerRoleAssignmentTransition({
        from: 'suspended',
        to: 'active',
        expectedVersion: 2,
        currentVersion: 2,
      }),
    ).not.toThrow();
    for (const [from, to] of [
      ['revoked', 'active'],
      ['expired', 'active'],
      ['active', 'invited'],
      ['invited', 'suspended'],
      ['bogus', 'active'],
    ] as const) {
      expect(() => assertCareerRoleAssignmentTransition({ from, to })).toThrow(
        CAREER_ACCESS_ERRORS.INVALID_TRANSITION,
      );
    }
    expect(() =>
      assertCareerRoleAssignmentTransition({
        from: 'active',
        to: 'suspended',
        expectedVersion: 1,
        currentVersion: 2,
      }),
    ).toThrow(CAREER_ACCESS_ERRORS.STALE_VERSION);
  });

  it('excludes protected attributes from ranking inputs, recursively', () => {
    const { inputs, removedAttributes } = sanitizeCareerRankingInputs({
      skills: ['typescript'],
      yearsExperience: 3,
      gender: 'x',
      profile: { dateOfBirth: '2000-01-01', Disability: 'y', headline: 'dev' },
      history: [{ religion: 'z', role: 'intern' }],
    });
    expect(inputs).toEqual({
      skills: ['typescript'],
      yearsExperience: 3,
      profile: { headline: 'dev' },
      history: [{ role: 'intern' }],
    });
    expect(removedAttributes).toEqual([
      'Disability',
      'dateOfBirth',
      'gender',
      'religion',
    ]);
  });

  it('redacts private payloads before logs or public events', () => {
    const redacted = redactCareerPrivatePayload({
      applicationId: 'app-1',
      resumeText: 'private',
      answers: ['private'],
      nested: {
        interviewNotes: 'private',
        accommodations: 'private',
        status: 'submitted',
      },
      accessToken: 'private',
    });
    expect(redacted).toEqual({
      applicationId: 'app-1',
      nested: { status: 'submitted' },
    });
    expect(JSON.stringify(redacted)).not.toContain('private');
  });

  it('strips protected/private keys from class instances, maps, and variants', () => {
    class Profile {
      gender = 'x';
      dob = '2000-01-01';
      headline = 'dev';
    }
    const { inputs } = sanitizeCareerRankingInputs({
      profile: new Profile(),
      extra: new Map<string, unknown>([
        ['citizenship', 'y'],
        ['skills', ['typescript']],
      ]),
      ｇｅｎｄｅｒ: 'x',
    });
    expect(JSON.stringify(inputs)).not.toContain('2000-01-01');
    expect(inputs).toEqual({
      profile: { headline: 'dev' },
      extra: { skills: ['typescript'] },
    });
    const redacted = redactCareerPrivatePayload({
      authToken: 's1',
      apiKey: 's2',
      resumeUrl: 's3',
      coverLetter: 's4',
      ssn: 's5',
      status: 'submitted',
    });
    expect(redacted).toEqual({ status: 'submitted' });
  });

  it('survives circular payloads and __proto__ keys without pollution', () => {
    const circular: Record<string, unknown> = { status: 'ok' };
    circular.self = circular;
    expect(redactCareerPrivatePayload(circular)).toEqual({
      status: 'ok',
      self: undefined,
    });
    const payload = JSON.parse(
      '{"__proto__":{"polluted":true},"status":"ok"}',
    ) as Record<string, unknown>;
    const out = redactCareerPrivatePayload(payload);
    expect(out).toEqual({ status: 'ok' });
    expect(
      (Object.getPrototypeOf(out) as Record<string, unknown>).polluted,
    ).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('builds audit metadata with actor, reason, time, and version only', () => {
    const decision = authorizeCareerAction({
      role: 'moderator',
      permission: 'moderation:act',
      actorId: 'user-mod-1',
    });
    expect(
      buildCareerAuditMetadata({
        actorId: 'user-mod-1',
        decision,
        reason: '  reported job listing  ',
        at: NOW,
      }),
    ).toEqual({
      actorId: 'user-mod-1',
      role: 'moderator',
      permission: 'moderation:act',
      allowed: true,
      code: 'CAREER_PERMISSION_GRANTED',
      scope: 'platform',
      reason: 'reported job listing',
      at: '2026-12-20T09:15:00.000Z',
      matrixVersion: CAREER_PERMISSION_MATRIX_VERSION,
    });
    expect(() =>
      buildCareerAuditMetadata({
        actorId: 'user-mod-1',
        decision,
        reason: ' ',
        at: NOW,
      }),
    ).toThrow(CAREER_ACCESS_ERRORS.REASON_REQUIRED);
  });
});

describe('CareerPermissionGuard', () => {
  function guardFor(permission: unknown, request: unknown) {
    const reflector = {
      getAllAndOverride: (key: string) =>
        key === CAREER_PERMISSION_KEY ? permission : undefined,
    } as unknown as Reflector;
    const context = {
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return () => new CareerPermissionGuard(reflector).canActivate(context);
  }

  it('allows a role holding the permission inside its tenant', () => {
    expect(
      guardFor('application:review', {
        user: { sub: RECRUITER, careerRole: 'recruiter', tenantId: TENANT_A },
        headers: {},
        params: {},
      })(),
    ).toBe(true);
  });

  it('denies routes without permission metadata', () => {
    expect(
      guardFor(undefined, {
        user: { sub: RECRUITER, careerRole: 'recruiter' },
        headers: {},
        params: {},
      }),
    ).toThrow(ForbiddenException);
  });

  it('denies unknown roles, missing actors, and missing tenant boundary', () => {
    expect(
      guardFor('application:review', {
        user: { sub: 'u1', role: 'tutor', tenantId: TENANT_A },
        headers: {},
        params: {},
      }),
    ).toThrow(ForbiddenException);
    expect(
      guardFor('job:read', {
        user: { role: 'student' },
        headers: {},
        params: {},
      }),
    ).toThrow(ForbiddenException);
    expect(
      guardFor('application:review', {
        user: { sub: RECRUITER, careerRole: 'recruiter' },
        headers: {},
        params: {},
      }),
    ).toThrow(ForbiddenException);
    expect(
      guardFor('finance:release', {
        user: { sub: STUDENT, role: 'student' },
        headers: {},
        params: {},
      }),
    ).toThrow(ForbiddenException);
  });

  it('does not accept a caller-supplied header or param as tenant boundary', () => {
    expect(
      guardFor('application:review', {
        user: { sub: RECRUITER, careerRole: 'recruiter' },
        headers: { 'x-tenant-id': TENANT_B },
        params: { organizationId: TENANT_B },
      }),
    ).toThrow(ForbiddenException);
  });

  it('denies instead of crashing when the request is missing', () => {
    expect(guardFor('job:read', undefined)).toThrow(ForbiddenException);
  });
});
