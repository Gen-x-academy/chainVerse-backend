import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AuditService } from '../../common/audit/audit.service';
import { CareerProfileService } from './career-profile.service';
import { CareerProfile, CareerProfileStatus, CareerProfileType } from '../schemas/career-profile.schema';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';

describe('CareerProfileService', () => {
  let service: CareerProfileService;
  const audit = { record: jest.fn().mockResolvedValue(null) };
  const profileModel: any = jest.fn();
  profileModel.findOne = jest.fn();
  profileModel.find = jest.fn();
  profileModel.findById = jest.fn();
  profileModel.findOneAndUpdate = jest.fn();
  const memberModel: any = { findOne: jest.fn() };

  const baseDoc = (over: any = {}) => ({
    id: 'p1',
    userId: 'u1',
    profileType: CareerProfileType.CANDIDATE,
    organizationId: null,
    status: CareerProfileStatus.DRAFT,
    version: 1,
    privacyControls: { showExperience: true },
    toObject() { return { ...this }; },
    ...over,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        CareerProfileService,
        { provide: getModelToken(CareerProfile.name), useValue: profileModel },
        { provide: getModelToken(OrganizationMember.name), useValue: memberModel },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get(CareerProfileService);
  });

  it('blocks recruiter profile create without org membership', async () => {
    memberModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(
      service.create({ profileType: CareerProfileType.RECRUITER, organizationId: '507f1f77bcf86cd799439011' } as any, { userId: 'u1', role: 'student' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects invalid status transition', async () => {
    profileModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(baseDoc({ status: CareerProfileStatus.ARCHIVED })) });
    await expect(
      service.changeStatus('p1', { status: CareerProfileStatus.ACTIVE, reason: 'x' } as any, { userId: 'u1', role: 'student' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns conflict on stale version update', async () => {
    profileModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(baseDoc()) });
    profileModel.findOneAndUpdate.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(
      service.update('p1', { headline: 'h' } as any, { userId: 'u1', role: 'student' } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('redacts private fields for non-owner reads', async () => {
    profileModel.findById.mockReturnValue({
      exec: jest.fn().mockResolvedValue(baseDoc({
        userId: 'other',
        status: CareerProfileStatus.ACTIVE,
        profileType: CareerProfileType.ALUMNI,
        alumniDirectoryVisible: true,
        experience: [{ title: 'x' }],
        locationPolicy: { city: 'Lagos' },
        delegatedToUserIds: ['u-secret'],
        privacyControls: { showExperience: false, showLocation: false, showEducation: true, showSkills: true, showPortfolio: true, showAvailability: false },
      })),
    });
    const result: any = await service.findOne('p1', { userId: 'viewer', role: 'student' } as any);
    expect(result.delegatedToUserIds).toBeUndefined();
    expect(result.experience).toEqual([]);
    expect(result.locationPolicy).toBeUndefined();
  });
});
