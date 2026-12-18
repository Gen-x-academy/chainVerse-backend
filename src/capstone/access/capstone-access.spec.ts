import {
  CAPSTONE_ACCESS_ERRORS,
  CAPSTONE_PERMISSION_MATRIX,
  CAPSTONE_ROLES,
  assertCapstonePermission,
  getCapstonePermissions,
  hasCapstonePermission,
  isCapstoneRole,
} from './capstone-access';

describe('capstone access matrix', () => {
  it('defines each requested role explicitly', () => {
    expect(CAPSTONE_ROLES).toEqual([
      'student',
      'tutor',
      'supervisor',
      'reviewer',
      'sponsor',
      'organization-staff',
      'ethics-officer',
      'finance-staff',
      'administrator',
    ]);
    expect(Object.keys(CAPSTONE_PERMISSION_MATRIX)).toHaveLength(9);
    expect(isCapstoneRole('reviewer')).toBe(true);
    expect(isCapstoneRole('admin')).toBe(false);
  });

  it('grants only each role’s assigned capabilities', () => {
    expect(hasCapstonePermission('student', 'deliverable:submit')).toBe(true);
    expect(hasCapstonePermission('student', 'ethics:decide')).toBe(false);
    expect(hasCapstonePermission('reviewer', 'proposal:review')).toBe(true);
    expect(hasCapstonePermission('reviewer', 'proposal:submit')).toBe(false);
    expect(hasCapstonePermission('sponsor', 'finance:read')).toBe(true);
    expect(hasCapstonePermission('sponsor', 'finance:release-payment')).toBe(
      false,
    );
    expect(hasCapstonePermission('ethics-officer', 'ethics:decide')).toBe(true);
    expect(hasCapstonePermission('ethics-officer', 'finance:read')).toBe(
      false,
    );
  });

  it('rejects unknown roles and permissions and throws on denied actions', () => {
    expect(() => getCapstonePermissions('admin')).toThrow(
      CAPSTONE_ACCESS_ERRORS.ROLE_INVALID,
    );
    expect(() =>
      hasCapstonePermission('student', 'project:delete'),
    ).toThrow(CAPSTONE_ACCESS_ERRORS.PERMISSION_INVALID);
    expect(() =>
      assertCapstonePermission('student', 'project:archive'),
    ).toThrow(CAPSTONE_ACCESS_ERRORS.PERMISSION_DENIED);
    expect(() =>
      assertCapstonePermission('finance-staff', 'finance:release-payment'),
    ).not.toThrow();
  });
});
