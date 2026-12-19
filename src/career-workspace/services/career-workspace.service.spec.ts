import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AuditService } from '../../common/audit/audit.service';
import { CareerWorkspaceService } from './career-workspace.service';
import { CareerProfileExport, CareerRoleContext, CareerTeamInvite, CareerWorkspace, CareerRoleType } from '../schemas/career-workspace.schema';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';

describe('CareerWorkspaceService', () => {
  let service: CareerWorkspaceService;
  const audit = { record: jest.fn().mockResolvedValue(null) };
  const workspaceModel: any = jest.fn(); workspaceModel.findOne = jest.fn();
  const roleModel: any = jest.fn(); roleModel.findOne = jest.fn(); roleModel.findOneAndUpdate = jest.fn();
  const inviteModel: any = jest.fn(); inviteModel.findOne = jest.fn(); inviteModel.find = jest.fn(); inviteModel.findOneAndUpdate = jest.fn();
  const exportModel: any = jest.fn();
  const memberModel: any = { findOne: jest.fn(), updateOne: jest.fn() };
  const profileModel: any = { find: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        CareerWorkspaceService,
        { provide: getModelToken(CareerWorkspace.name), useValue: workspaceModel },
        { provide: getModelToken(CareerRoleContext.name), useValue: roleModel },
        { provide: getModelToken(CareerTeamInvite.name), useValue: inviteModel },
        { provide: getModelToken(CareerProfileExport.name), useValue: exportModel },
        { provide: getModelToken(OrganizationMember.name), useValue: memberModel },
        { provide: getModelToken('CareerProfileRecord'), useValue: profileModel },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get(CareerWorkspaceService);
  });

  it('requires org id when switching to recruiter role', async () => {
    await expect(service.switchRole({ userId: 'u1', role: 'student' } as any, { role: CareerRoleType.RECRUITER } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invite acceptance when email mismatches actor', async () => {
    inviteModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id:'i1', status:'pending', email:'other@example.com', expiresAt: new Date(Date.now()+100000), version:1 }) });
    await expect(service.acceptInvite({ token: 't' } as any, { userId:'u1', role:'student', email:'me@example.com' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
