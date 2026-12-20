import { CapstoneGuardianConsentAuditService } from './capstone-guardian-consent-audit.service';
import { CapstoneGuardianConsentRepository } from './capstone-guardian-consent.repository';
import { CapstoneGuardianConsentService } from './capstone-guardian-consent.service';
import {
  CapstoneConsentScope,
  ConsentRevocationReason,
  GuardianConsentActor,
  GuardianConsentBasis,
  GuardianConsentStanding,
  GuardianRelationshipKind,
  RelationshipVerificationStatus,
} from './capstone-guardian-consent.types';

const tenant = 'tenant-a';
const hash1 = 'a'.repeat(64);
const hash2 = 'b'.repeat(64);
const future = () => new Date(Date.now() + 90 * 86_400_000).toISOString();

const admin: GuardianConsentActor = {
  actorId: 'admin-1',
  tenantId: tenant,
  roles: ['admin'],
};
const guardian: GuardianConsentActor = {
  actorId: 'guardian-1',
  tenantId: tenant,
  roles: ['student'],
};
const participant: GuardianConsentActor = {
  actorId: 'student-1',
  tenantId: tenant,
  roles: ['student'],
};
const stranger: GuardianConsentActor = {
  actorId: 'student-2',
  tenantId: tenant,
  roles: ['student'],
};

function build(notifier?: { reconsentRequired: jest.Mock }) {
  const repository = new CapstoneGuardianConsentRepository();
  const audit = new CapstoneGuardianConsentAuditService();
  const service = new CapstoneGuardianConsentService(
    repository,
    audit,
    notifier as never,
  );
  return { repository, audit, service };
}

async function seed(
  service: CapstoneGuardianConsentService,
  overrides: {
    verificationStatus?: RelationshipVerificationStatus;
    requiredScopes?: CapstoneConsentScope[];
  } = {},
) {
  const requirement = await service.recordRequirement(admin, tenant, {
    idempotencyKey: 'req-00000001',
    projectId: 'project-1',
    participantId: 'student-1',
    basis: GuardianConsentBasis.MINOR_PARTICIPANT,
    requiredScopes: overrides.requiredScopes ?? [
      CapstoneConsentScope.PROJECT_PARTICIPATION,
      CapstoneConsentScope.DATA_PROCESSING,
    ],
    materialVersion: 1,
    materialHash: hash1,
  });
  const relationship = await service.recordRelationship(admin, tenant, {
    idempotencyKey: 'rel-00000001',
    participantId: 'student-1',
    guardianId: 'guardian-1',
    relationship: GuardianRelationshipKind.LEGAL_GUARDIAN,
    verifiedRelationshipRef: 'provider:ref-123',
    verificationStatus:
      overrides.verificationStatus ?? RelationshipVerificationStatus.VERIFIED,
  });
  return { requirement, relationship };
}

const grantDto = (relationshipId: string, key = 'grant-000001') => ({
  idempotencyKey: key,
  projectId: 'project-1',
  participantId: 'student-1',
  relationshipId,
  scopes: [
    CapstoneConsentScope.PROJECT_PARTICIPATION,
    CapstoneConsentScope.DATA_PROCESSING,
  ],
  materialVersion: 1,
  materialHash: hash1,
  expiresAt: future(),
});

describe('CapstoneGuardianConsentService (CAPSTONE-051)', () => {
  it('grants scoped consent and reports current standing', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    expect(
      service.getStanding(admin, tenant, 'project-1', 'student-1').standing,
    ).toBe(GuardianConsentStanding.MISSING);

    const consent = await service.grantConsent(
      guardian,
      tenant,
      grantDto(relationship.id),
    );
    expect(consent.created).toBe(true);
    expect(consent.status).toBe('granted');

    const standing = service.getStanding(
      participant,
      tenant,
      'project-1',
      'student-1',
    );
    expect(standing.standing).toBe(GuardianConsentStanding.CURRENT);
    expect(standing.compliant).toBe(true);
    expect(() =>
      service.assertConsent(
        tenant,
        'project-1',
        'student-1',
        CapstoneConsentScope.DATA_PROCESSING,
      ),
    ).not.toThrow();
    // No requirement → nothing to enforce.
    expect(() =>
      service.assertConsent(
        tenant,
        'project-1',
        'student-9',
        CapstoneConsentScope.DATA_PROCESSING,
      ),
    ).not.toThrow();
  });

  it('partial scope grant is not compliant and assertConsent denies missing scope', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    await service.grantConsent(guardian, tenant, {
      ...grantDto(relationship.id),
      scopes: [CapstoneConsentScope.PROJECT_PARTICIPATION],
    });
    const standing = service.getStanding(
      admin,
      tenant,
      'project-1',
      'student-1',
    );
    expect(standing.standing).toBe(GuardianConsentStanding.PARTIAL);
    expect(standing.missingScopes).toEqual([
      CapstoneConsentScope.DATA_PROCESSING,
    ]);
    expect(() =>
      service.assertConsent(
        tenant,
        'project-1',
        'student-1',
        CapstoneConsentScope.DATA_PROCESSING,
      ),
    ).toThrow(/Guardian consent is required/);
  });

  it('denies self-consent, strangers, non-admins and cross-tenant actors', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    await expect(
      service.grantConsent(participant, tenant, grantDto(relationship.id)),
    ).rejects.toThrow(/own guardian/);
    await expect(
      service.grantConsent(
        stranger,
        tenant,
        grantDto(relationship.id, 'grant-000002'),
      ),
    ).rejects.toThrow(/access denied/);
    await expect(
      service.recordRequirement(participant, tenant, {
        idempotencyKey: 'req-00000002',
        projectId: 'project-2',
        participantId: 'student-1',
        basis: GuardianConsentBasis.INSTITUTIONAL_POLICY,
        requiredScopes: [CapstoneConsentScope.PROJECT_PARTICIPATION],
        materialVersion: 1,
        materialHash: hash1,
      }),
    ).rejects.toThrow(/access denied/);
    expect(() =>
      service.getStanding(
        { ...admin, tenantId: 'tenant-b' },
        tenant,
        'project-1',
        'student-1',
      ),
    ).toThrow(/access denied/);
    expect(() =>
      service.getStanding(stranger, tenant, 'project-1', 'student-1'),
    ).toThrow(/access denied/);
  });

  it('rejects unverified relationships and self-guardian relationships', async () => {
    const { service } = build();
    const { relationship } = await seed(service, {
      verificationStatus: RelationshipVerificationStatus.PENDING,
    });
    await expect(
      service.grantConsent(guardian, tenant, grantDto(relationship.id)),
    ).rejects.toThrow(/not verified/);
    await expect(
      service.recordRelationship(admin, tenant, {
        idempotencyKey: 'rel-00000002',
        participantId: 'student-1',
        guardianId: 'student-1',
        relationship: GuardianRelationshipKind.OTHER,
        verifiedRelationshipRef: 'provider:ref-999',
        verificationStatus: RelationshipVerificationStatus.VERIFIED,
      }),
    ).rejects.toThrow(/own guardian/);
  });

  it('rejects stale material, unrequired scopes and bad expiry', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    await expect(
      service.grantConsent(guardian, tenant, {
        ...grantDto(relationship.id),
        materialHash: hash2,
      }),
    ).rejects.toThrow(/re-consent is required/);
    await expect(
      service.grantConsent(guardian, tenant, {
        ...grantDto(relationship.id, 'grant-000003'),
        scopes: [CapstoneConsentScope.PUBLIC_SHOWCASE],
      }),
    ).rejects.toThrow(/subset/);
    await expect(
      service.grantConsent(guardian, tenant, {
        ...grantDto(relationship.id, 'grant-000004'),
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      }),
    ).rejects.toThrow(/in the future/);
    await expect(
      service.grantConsent(guardian, tenant, {
        ...grantDto(relationship.id, 'grant-000005'),
        expiresAt: new Date(Date.now() + 400 * 86_400_000).toISOString(),
      }),
    ).rejects.toThrow(/366 days/);
  });

  it('material change forces re-consent; re-grant supersedes the prior decision', async () => {
    const notifier = {
      reconsentRequired: jest.fn().mockResolvedValue(undefined),
    };
    const { service, repository } = build(notifier);
    const { requirement, relationship } = await seed(service);
    const first = await service.grantConsent(
      guardian,
      tenant,
      grantDto(relationship.id),
    );

    await expect(
      service.recordMaterialChange(admin, tenant, requirement.id, {
        idempotencyKey: 'mat-00000000',
        expectedVersion: 99,
        materialVersion: 2,
        materialHash: hash2,
      }),
    ).rejects.toThrow(/changed since it was read/);

    await service.recordMaterialChange(admin, tenant, requirement.id, {
      idempotencyKey: 'mat-00000001',
      expectedVersion: 1,
      materialVersion: 2,
      materialHash: hash2,
    });
    expect(notifier.reconsentRequired).toHaveBeenCalledTimes(1);
    expect(
      service.getStanding(admin, tenant, 'project-1', 'student-1').standing,
    ).toBe(GuardianConsentStanding.RECONSENT_REQUIRED);

    const second = await service.grantConsent(guardian, tenant, {
      ...grantDto(relationship.id, 'grant-000006'),
      materialVersion: 2,
      materialHash: hash2,
    });
    expect(second.created).toBe(true);
    expect(repository.getConsent(tenant, first.id)?.status).toBe('superseded');
    expect(
      service.getStanding(admin, tenant, 'project-1', 'student-1').standing,
    ).toBe(GuardianConsentStanding.CURRENT);
  });

  it('revocation is terminal, reason-coded and idempotent', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    const consent = await service.grantConsent(
      guardian,
      tenant,
      grantDto(relationship.id),
    );
    const revoked = await service.revokeConsent(guardian, tenant, consent.id, {
      idempotencyKey: 'rev-00000001',
      reason: ConsentRevocationReason.GUARDIAN_REQUEST,
      expectedVersion: 1,
    });
    expect(revoked.status).toBe('revoked');
    expect(revoked.revocationReason).toBe('guardian_request');
    const again = await service.revokeConsent(guardian, tenant, consent.id, {
      idempotencyKey: 'rev-00000002',
      reason: ConsentRevocationReason.ADMINISTRATIVE,
    });
    expect(again.status).toBe('revoked');
    expect(again.revocationReason).toBe('guardian_request');
    expect(
      service.getStanding(admin, tenant, 'project-1', 'student-1').standing,
    ).toBe(GuardianConsentStanding.REVOKED);
  });

  it('expired consent reads as expired in standing and view', async () => {
    jest.useFakeTimers({ doNotFake: ['setTimeout'] });
    try {
      jest.setSystemTime(new Date('2026-12-20T00:00:00Z'));
      const { service } = build();
      const { relationship } = await seed(service);
      const consent = await service.grantConsent(guardian, tenant, {
        ...grantDto(relationship.id),
        expiresAt: '2027-01-20T00:00:00Z',
      });
      jest.setSystemTime(new Date('2027-02-01T00:00:00Z'));
      expect(service.getConsent(admin, tenant, consent.id).status).toBe(
        'expired',
      );
      expect(
        service.getStanding(admin, tenant, 'project-1', 'student-1').standing,
      ).toBe(GuardianConsentStanding.EXPIRED);
    } finally {
      jest.useRealTimers();
    }
  });

  it('concurrent identical grants create exactly one decision; key reuse with new payload conflicts', async () => {
    const { service, repository } = build();
    const { relationship } = await seed(service);
    const dto = grantDto(relationship.id);
    const results = await Promise.all([
      service.grantConsent(guardian, tenant, dto),
      service.grantConsent(guardian, tenant, { ...dto }),
      service.grantConsent(
        guardian,
        tenant,
        grantDto(relationship.id, 'grant-000007'),
      ),
    ]);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(
      repository.listConsents(tenant, 'project-1', 'student-1'),
    ).toHaveLength(1);
    await expect(
      service.grantConsent(guardian, tenant, {
        ...dto,
        scopes: [CapstoneConsentScope.PROJECT_PARTICIPATION],
      }),
    ).rejects.toThrow(/different payload/);
  });

  it('notifier failure does not roll back a material change and is audited', async () => {
    const notifier = {
      reconsentRequired: jest.fn().mockRejectedValue(new Error('down')),
    };
    const { service } = build(notifier);
    const { requirement } = await seed(service);
    const changed = await service.recordMaterialChange(
      admin,
      tenant,
      requirement.id,
      {
        idempotencyKey: 'mat-00000002',
        expectedVersion: 1,
        materialVersion: 2,
        materialHash: hash2,
      },
    );
    expect(changed.materialVersion).toBe(2);
    const audit = service.getAudit(admin, tenant);
    expect(
      audit.some(
        (e) => e.action === 'guardian-consent.notify' && e.outcome === 'failed',
      ),
    ).toBe(true);
    // Audit carries no private payloads.
    expect(JSON.stringify(audit)).not.toContain('provider:ref-123');
  });

  it('a second guardian grant unions scopes instead of superseding the first', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    await service.grantConsent(guardian, tenant, {
      ...grantDto(relationship.id),
      scopes: [CapstoneConsentScope.PROJECT_PARTICIPATION],
    });
    const second = await service.recordRelationship(admin, tenant, {
      idempotencyKey: 'rel-00000003',
      participantId: 'student-1',
      guardianId: 'guardian-2',
      relationship: GuardianRelationshipKind.PARENT,
      verifiedRelationshipRef: 'provider:ref-456',
      verificationStatus: RelationshipVerificationStatus.VERIFIED,
    });
    await service.grantConsent(
      { actorId: 'guardian-2', tenantId: tenant, roles: ['student'] },
      tenant,
      {
        ...grantDto(second.id, 'grant-000008'),
        scopes: [CapstoneConsentScope.DATA_PROCESSING],
      },
    );
    expect(
      service.getStanding(admin, tenant, 'project-1', 'student-1').standing,
    ).toBe(GuardianConsentStanding.CURRENT);
  });

  it('relationship ref is hidden from the participant view', async () => {
    const { service } = build();
    const { relationship } = await seed(service);
    expect(relationship.verifiedRelationshipRef).toBe('provider:ref-123');
    const participantView = service.getRelationship(
      participant,
      tenant,
      relationship.id,
    );
    expect(participantView.verifiedRelationshipRef).toBeUndefined();
    expect(() =>
      service.getRelationship(stranger, tenant, relationship.id),
    ).toThrow(/access denied/);
  });
});
