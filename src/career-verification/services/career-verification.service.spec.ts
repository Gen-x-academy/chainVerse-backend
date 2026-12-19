import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AuditService } from '../../common/audit/audit.service';
import { CareerVerificationService } from './career-verification.service';
import { CareerVerification, VerificationStatus, VerificationSubjectType } from '../schemas/career-verification.schema';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';

describe('CareerVerificationService', () => {
  let service: CareerVerificationService;
  const audit = { record: jest.fn().mockResolvedValue(null) };
  const model: any = jest.fn();
  model.findOne = jest.fn();
  model.findById = jest.fn();
  model.find = jest.fn();
  model.findOneAndUpdate = jest.fn();
  const memberModel: any = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        CareerVerificationService,
        { provide: getModelToken(CareerVerification.name), useValue: model },
        { provide: getModelToken(OrganizationMember.name), useValue: memberModel },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get(CareerVerificationService);
  });

  it('requires consent for candidate verification submit', async () => {
    await expect(service.submit({ subjectType: VerificationSubjectType.CANDIDATE, subjectId: 'u1' } as any, { userId: 'u1', role: 'student' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks non-admin review', async () => {
    await expect(service.review('v1', { status: VerificationStatus.VERIFIED } as any, { userId: 'u1', role: 'student' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
