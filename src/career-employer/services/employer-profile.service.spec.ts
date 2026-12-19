import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AuditService } from '../../common/audit/audit.service';
import { EmployerProfileService } from './employer-profile.service';
import { EmployerProfile, EmployerProfileStatus } from '../schemas/employer-profile.schema';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';

describe('EmployerProfileService', () => {
  let service: EmployerProfileService;
  const audit = { record: jest.fn().mockResolvedValue(null) };
  const model: any = jest.fn();
  model.findOne = jest.fn();
  model.find = jest.fn();
  model.findById = jest.fn();
  model.findOneAndUpdate = jest.fn();
  const memberModel: any = { findOne: jest.fn() };
  const doc = (over: any = {}) => ({
    id: 'e1', organizationId: 'org1', status: EmployerProfileStatus.ACTIVE, version: 1, verificationBadges: [],
    toObject() { return { ...this }; }, ...over,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        EmployerProfileService,
        { provide: getModelToken(EmployerProfile.name), useValue: model },
        { provide: getModelToken(OrganizationMember.name), useValue: memberModel },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get(EmployerProfileService);
  });

  it('rejects suspension by non-platform admin', async () => {
    model.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc()) });
    await expect(
      service.changeStatus('e1', { status: EmployerProfileStatus.SUSPENDED, reason: 'policy' } as any, { userId: 'u1', role: 'student' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects invalid transition', async () => {
    model.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc({ status: EmployerProfileStatus.ARCHIVED })) });
    await expect(
      service.changeStatus('e1', { status: EmployerProfileStatus.ACTIVE, reason: 'x' } as any, { userId: 'admin', role: 'admin' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sanitizes public profile', async () => {
    model.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc({ suspensionReason: 'secret', verificationBadges: [{ type: 'domain', status: 'verified', issuer: 'dns', evidenceRef: 'private-ref', verifiedAt: new Date('2026-01-01') }] })) });
    const res: any = await service.getPublic('e1');
    expect(res.suspensionReason).toBeUndefined();
    expect(res.verificationBadges[0].evidenceRef).toBeUndefined();
    expect(res.verificationBadges[0].issuer).toBe('dns');
  });
});
