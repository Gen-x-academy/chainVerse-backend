import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProjectTeamsService } from './project-teams.service';
import {
  ProjectTeamRole,
  ProjectTeamStatus,
  TeamInvitationStatus,
  TeamFormationRequestStatus,
  TeamApprovalDecision,
} from './project-teams.types';

type MockRepo = {
  createFormationRequest: jest.Mock;
  findFormationRequestById: jest.Mock;
  findFormationRequestByIdempotencyKey: jest.Mock;
  listFormationRequests: jest.Mock;
  updateFormationRequestStatus: jest.Mock;
  createInvitation: jest.Mock;
  findInvitationById: jest.Mock;
  findInvitationByIdempotencyKey: jest.Mock;
  listInvitationsForTeam: jest.Mock;
  updateInvitationStatus: jest.Mock;
  createApproval: jest.Mock;
  findApproval: jest.Mock;
  listApprovalsForTeam: jest.Mock;
  createMembership: jest.Mock;
  findMembership: jest.Mock;
  listMembershipsForTeam: jest.Mock;
  reserveCapacity: jest.Mock;
  releaseCapacity: jest.Mock;
  getCapacity: jest.Mock;
  createRoleDefinition: jest.Mock;
  findRoleDefinition: jest.Mock;
  listRoleDefinitions: jest.Mock;
  updateRoleDefinition: jest.Mock;
  withTransaction: jest.Mock;
};

type MockAudit = { record: jest.Mock };
type MockEvents = { publish: jest.Mock };
type MockClock = { now: jest.Mock };
type MockIdGenerator = { next: jest.Mock };

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const PROJECT_ID = 'project-1';
const INITIATOR_ID = 'user-initiator';
const SUPERVISOR_ID = 'user-supervisor';
const MEMBER_ID = 'user-member';
const OTHER_MEMBER_ID = 'user-other-member';

function createMockRepo(): MockRepo {
  const repo: MockRepo = {
    createFormationRequest: jest.fn(),
    findFormationRequestById: jest.fn(),
    findFormationRequestByIdempotencyKey: jest.fn(),
    listFormationRequests: jest.fn(),
    updateFormationRequestStatus: jest.fn(),
    createInvitation: jest.fn(),
    findInvitationById: jest.fn(),
    findInvitationByIdempotencyKey: jest.fn(),
    listInvitationsForTeam: jest.fn(),
    updateInvitationStatus: jest.fn(),
    createApproval: jest.fn(),
    findApproval: jest.fn(),
    listApprovalsForTeam: jest.fn(),
    createMembership: jest.fn(),
    findMembership: jest.fn(),
    listMembershipsForTeam: jest.fn(),
    reserveCapacity: jest.fn(),
    releaseCapacity: jest.fn(),
    getCapacity: jest.fn(),
    createRoleDefinition: jest.fn(),
    findRoleDefinition: jest.fn(),
    listRoleDefinitions: jest.fn(),
    updateRoleDefinition: jest.fn(),
    withTransaction: jest.fn(),
  };

  repo.withTransaction.mockImplementation(async (fn: (tx: MockRepo) => Promise<unknown>) => fn(repo));
  return repo;
}

function createService(overrides?: {
  repo?: MockRepo;
  audit?: MockAudit;
  events?: MockEvents;
  clock?: MockClock;
  ids?: MockIdGenerator;
}) {
  const repo = overrides?.repo ?? createMockRepo();
  const audit: MockAudit = overrides?.audit ?? { record: jest.fn().mockResolvedValue(undefined) };
  const events: MockEvents = overrides?.events ?? { publish: jest.fn().mockResolvedValue(undefined) };
  const clock: MockClock = overrides?.clock ?? { now: jest.fn().mockReturnValue(new Date('2026-11-18T12:00:00.000Z')) };
  const ids: MockIdGenerator = overrides?.ids ?? { next: jest.fn().mockReturnValue('generated-id-1') };

  const service = new ProjectTeamsService(
    repo as never,
    audit as never,
    events as never,
    clock as never,
    ids as never,
  );

  return { service, repo, audit, events, clock, ids };
}

function makeFormationRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'team-1',
    tenantId: TENANT_A,
    projectId: PROJECT_ID,
    initiatorId: INITIATOR_ID,
    title: 'Research Team Alpha',
    summary: 'Team for capstone research',
    status: TeamFormationRequestStatus.PENDING,
    requestedRoles: [
      { role: ProjectTeamRole.LEAD, count: 1, requiredSkills: ['leadership'] },
      { role: ProjectTeamRole.RESEARCHER, count: 2, requiredSkills: ['data-analysis'] },
    ],
    skillCoverage: ['data-analysis', 'machine-learning'],
    expiresAt: new Date('2026-12-18T12:00:00.000Z'),
    idempotencyKey: 'idem-1',
    createdAt: new Date('2026-11-18T12:00:00.000Z'),
    updatedAt: new Date('2026-11-18T12:00:00.000Z'),
    ...overrides,
  };
}

function makeInvitation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'invite-1',
    tenantId: TENANT_A,
    teamId: 'team-1',
    projectId: PROJECT_ID,
    inviteeId: MEMBER_ID,
    invitedById: INITIATOR_ID,
    intendedRole: ProjectTeamRole.RESEARCHER,
    terms: 'Standard capstone terms',
    status: TeamInvitationStatus.PENDING,
    expiresAt: new Date('2026-12-18T12:00:00.000Z'),
    idempotencyKey: 'invite-idem-1',
    createdAt: new Date('2026-11-18T12:00:00.000Z'),
    updatedAt: new Date('2026-11-18T12:00:00.000Z'),
    ...overrides,
  };
}

function makeRoleDefinition(overrides: Record<string, unknown> = {}) {
  return {
    id: 'role-1',
    tenantId: TENANT_A,
    projectId: PROJECT_ID,
    name: ProjectTeamRole.RESEARCHER,
    displayName: 'Researcher',
    responsibilities: ['Conduct literature review', 'Design experiments'],
    permissionScopes: ['project:read', 'research:write'],
    isCustom: false,
    createdAt: new Date('2026-11-18T12:00:00.000Z'),
    updatedAt: new Date('2026-11-18T12:00:00.000Z'),
    ...overrides,
  };
}

describe('ProjectTeamsService', () => {
  describe('CAPSTONE-041: createFormationRequest', () => {
    const validInput = {
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      initiatorId: INITIATOR_ID,
      title: 'Research Team Alpha',
      summary: 'Team for capstone research',
      requestedRoles: [
        { role: ProjectTeamRole.LEAD, count: 1, requiredSkills: ['leadership'] },
        { role: ProjectTeamRole.RESEARCHER, count: 2, requiredSkills: ['data-analysis'] },
      ],
      skillCoverage: ['data-analysis', 'machine-learning'],
      expiresAt: new Date('2026-12-18T12:00:00.000Z'),
      idempotencyKey: 'idem-1',
      actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: ['team:create'] },
    };

    it('creates a formation request for an eligible participant', async () => {
      const { service, repo, audit, events } = createService();
      repo.findFormationRequestByIdempotencyKey.mockResolvedValue(null);
      repo.createFormationRequest.mockImplementation(async (data: Record<string, unknown>) => makeFormationRequest(data));

      const result = await service.createFormationRequest(validInput as never);

      expect(result.id).toBe('team-1');
      expect(result.status).toBe(TeamFormationRequestStatus.PENDING);
      expect(repo.createFormationRequest).toHaveBeenCalledTimes(1);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'team.formation_request.created',
          tenantId: TENANT_A,
          actorId: INITIATOR_ID,
          resourceId: 'team-1',
        }),
      );
      expect(events.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'team.formation_request.created', tenantId: TENANT_A }),
      );
    });

    it('rejects invalid input with actionable errors', async () => {
      const { service, repo } = createService();

      await expect(
        service.createFormationRequest({ ...validInput, title: '' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createFormationRequest({ ...validInput, requestedRoles: [] } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createFormationRequest({
          ...validInput,
          expiresAt: new Date('2026-11-01T00:00:00.000Z'),
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(repo.createFormationRequest).not.toHaveBeenCalled();
    });

    it('rejects requests when the actor lacks permission', async () => {
      const { service, repo } = createService();

      await expect(
        service.createFormationRequest({
          ...validInput,
          actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: [] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(repo.createFormationRequest).not.toHaveBeenCalled();
    });

    it('enforces tenant boundaries', async () => {
      const { service, repo } = createService();

      await expect(
        service.createFormationRequest({
          ...validInput,
          actor: { userId: INITIATOR_ID, tenantId: TENANT_B, permissions: ['team:create'] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(repo.createFormationRequest).not.toHaveBeenCalled();
    });

    it('is idempotent for retried requests with the same idempotency key', async () => {
      const { service, repo } = createService();
      const existing = makeFormationRequest();
      repo.findFormationRequestByIdempotencyKey.mockResolvedValue(existing);

      const result = await service.createFormationRequest(validInput as never);

      expect(result).toEqual(existing);
      expect(repo.createFormationRequest).not.toHaveBeenCalled();
    });

    it('does not duplicate formation requests under concurrent retries', async () => {
      const { service, repo } = createService();
      let stored: ReturnType<typeof makeFormationRequest> | null = null;
      repo.findFormationRequestByIdempotencyKey.mockImplementation(async () => stored);
      repo.createFormationRequest.mockImplementation(async (data: Record<string, unknown>) => {
        if (stored) {
          throw new ConflictException('Duplicate formation request');
        }
        stored = makeFormationRequest(data);
        return stored;
      });

      const results = await Promise.allSettled([
        service.createFormationRequest(validInput as never),
        service.createFormationRequest(validInput as never),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect(repo.createFormationRequest).toHaveBeenCalledTimes(1);
    });

    it('surfaces dependency failures without leaking private payloads', async () => {
      const { service, repo, audit } = createService();
      repo.findFormationRequestByIdempotencyKey.mockResolvedValue(null);
      repo.createFormationRequest.mockRejectedValue(new Error('database unavailable'));

      await expect(service.createFormationRequest(validInput as never)).rejects.toThrow('database unavailable');
      expect(audit.record).not.toHaveBeenCalled();
    });
  });

  describe('CAPSTONE-042: inviteParticipant', () => {
    const validInvite = {
      tenantId: TENANT_A,
      teamId: 'team-1',
      projectId: PROJECT_ID,
      inviteeId: MEMBER_ID,
      invitedById: INITIATOR_ID,
      intendedRole: ProjectTeamRole.RESEARCHER,
      terms: 'Standard capstone terms',
      expiresAt: new Date('2026-12-18T12:00:00.000Z'),
      idempotencyKey: 'invite-idem-1',
      actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: ['team:invite'] },
    };

    it('sends a scoped invitation with privacy-safe project context', async () => {
      const { service, repo, audit, events } = createService();
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest());
      repo.findInvitationByIdempotencyKey.mockResolvedValue(null);
      repo.createInvitation.mockImplementation(async (data: Record<string, unknown>) => makeInvitation(data));

      const result = await service.inviteParticipant(validInvite as never);

      expect(result.status).toBe(TeamInvitationStatus.PENDING);
      expect(result.intendedRole).toBe(ProjectTeamRole.RESEARCHER);
      expect(repo.createInvitation).toHaveBeenCalledTimes(1);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'team.invitation.sent',
          tenantId: TENANT_A,
          actorId: INITIATOR_ID,
          resourceId: 'invite-1',
        }),
      );
      expect(events.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'team.invitation.sent', tenantId: TENANT_A }),
      );
    });

    it('rejects invitations to expired or stale teams', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(
        makeFormationRequest({ expiresAt: new Date('2026-11-01T00:00:00.000Z') }),
      );

      await expect(service.inviteParticipant(validInvite as never)).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.createInvitation).not.toHaveBeenCalled();
    });

    it('rejects invitations when the team does not exist', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(null);

      await expect(service.inviteParticipant(validInvite as never)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects invitations across tenant boundaries', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest({ tenantId: TENANT_B }));

      await expect(service.inviteParticipant(validInvite as never)).rejects.toBeInstanceOf(ForbiddenException);
      expect(repo.createInvitation).not.toHaveBeenCalled();
    });

    it('rejects invitations when the actor lacks permission', async () => {
      const { service, repo } = createService();

      await expect(
        service.inviteParticipant({
          ...validInvite,
          actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: [] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('is idempotent for retried invitations', async () => {
      const { service, repo } = createService();
      const existing = makeInvitation();
      repo.findInvitationByIdempotencyKey.mockResolvedValue(existing);

      const result = await service.inviteParticipant(validInvite as never);

      expect(result).toEqual(existing);
      expect(repo.createInvitation).not.toHaveBeenCalled();
    });

    it('does not duplicate invitations under concurrent retries', async () => {
      const { service, repo } = createService();
      let stored: ReturnType<typeof makeInvitation> | null = null;
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest());
      repo.findInvitationByIdempotencyKey.mockImplementation(async () => stored);
      repo.createInvitation.mockImplementation(async (data: Record<string, unknown>) => {
        if (stored) {
          throw new ConflictException('Duplicate invitation');
        }
        stored = makeInvitation(data);
        return stored;
      });

      const results = await Promise.allSettled([
        service.inviteParticipant(validInvite as never),
        service.inviteParticipant(validInvite as never),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      expect(results.filter((r) => r.status === 'rejected').length).toBe(1);
      expect(repo.createInvitation).toHaveBeenCalledTimes(1);
    });

    it('surfaces dependency failures', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockRejectedValue(new Error('repository timeout'));

      await expect(service.inviteParticipant(validInvite as never)).rejects.toThrow('repository timeout');
    });
  });

  describe('CAPSTONE-043: mutual team acceptance', () => {
    const memberApproval = {
      tenantId: TENANT_A,
      teamId: 'team-1',
      projectId: PROJECT_ID,
      approverId: MEMBER_ID,
      approverRole: 'member',
      decision: TeamApprovalDecision.APPROVE,
      idempotencyKey: 'approval-member-1',
      actor: { userId: MEMBER_ID, tenantId: TENANT_A, permissions: ['team:accept'] },
    };

    const supervisorApproval = {
      tenantId: TENANT_A,
      teamId: 'team-1',
      projectId: PROJECT_ID,
      approverId: SUPERVISOR_ID,
      approverRole: 'supervisor',
      decision: TeamApprovalDecision.APPROVE,
      idempotencyKey: 'approval-supervisor-1',
      actor: { userId: SUPERVISOR_ID, tenantId: TENANT_A, permissions: ['team:approve'] },
    };

    it('activates the team after both member and supervisor approvals', async () => {
      const { service, repo, audit, events } = createService();
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest());
      repo.findApproval.mockResolvedValue(null);
      repo.createApproval.mockImplementation(async (data: Record<string, unknown>) => ({
        id: 'approval-1',
        ...data,
        createdAt: new Date('2026-11-18T12:00:00.000Z'),
      }));
      repo.listApprovalsForTeam
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { approverRole: 'member', decision: TeamApprovalDecision.APPROVE },
        ])
        .mockResolvedValueOnce([
          { approverRole: 'member', decision: TeamApprovalDecision.APPROVE },
          { approverRole: 'supervisor', decision: TeamApprovalDecision.APPROVE },
        ]);
      repo.getCapacity.mockResolvedValue({ maxMembers: 5, reserved: 0 });
      repo.reserveCapacity.mockResolvedValue({ maxMembers: 5, reserved: 1 });
      repo.createMembership.mockResolvedValue({ id: 'membership-1', teamId: 'team-1', userId: MEMBER_ID });
      repo.updateFormationRequestStatus.mockResolvedValue(
        makeFormationRequest({ status: TeamFormationRequestStatus.ACTIVE }),
      );

      await service.recordApproval(memberApproval as never);
      expect(repo.reserveCapacity).not.toHaveBeenCalled();

      const result = await service.recordApproval(supervisorApproval as never);

      expect(result.status).toBe(TeamFormationRequestStatus.ACTIVE);
      expect(repo.reserveCapacity).toHaveBeenCalledTimes(1);
      expect(repo.createMembership).toHaveBeenCalledTimes(1);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team.activated', tenantId: TENANT_A }),
      );
      expect(events.publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'team.activated', tenantId: TENANT_A }),
      );
    });

    it('rejects approval when capacity is exhausted', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest());
      repo.findApproval.mockResolvedValue(null);
      repo.createApproval.mockResolvedValue({ id: 'approval-1' });
      repo.listApprovalsForTeam.mockResolvedValue([
        { approverRole: 'member', decision: TeamApprovalDecision.APPROVE },
        { approverRole: 'supervisor', decision: TeamApprovalDecision.APPROVE },
      ]);
      repo.getCapacity.mockResolvedValue({ maxMembers: 1, reserved: 1 });
      repo.reserveCapacity.mockRejectedValue(new ConflictException('Team capacity exhausted'));

      await expect(service.recordApproval(supervisorApproval as never)).rejects.toBeInstanceOf(ConflictException);
      expect(repo.createMembership).not.toHaveBeenCalled();
    });

    it('rejects stale approvals for expired teams', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(
        makeFormationRequest({ expiresAt: new Date('2026-11-01T00:00:00.000Z') }),
      );

      await expect(service.recordApproval(memberApproval as never)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects approvals from unauthorized actors', async () => {
      const { service, repo } = createService();

      await expect(
        service.recordApproval({
          ...memberApproval,
          actor: { userId: MEMBER_ID, tenantId: TENANT_A, permissions: [] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(repo.createApproval).not.toHaveBeenCalled();
    });

    it('enforces tenant boundaries on approvals', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest({ tenantId: TENANT_B }));

      await expect(service.recordApproval(memberApproval as never)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('is idempotent for duplicate approval submissions', async () => {
      const { service, repo } = createService();
      const existing = {
        id: 'approval-1',
        tenantId: TENANT_A,
        teamId: 'team-1',
        approverId: MEMBER_ID,
        approverRole: 'member',
        decision: TeamApprovalDecision.APPROVE,
      };
      repo.findApproval.mockResolvedValue(existing);

      const result = await service.recordApproval(memberApproval as never);

      expect(result).toEqual(existing);
      expect(repo.createApproval).not.toHaveBeenCalled();
    });

    it('does not duplicate membership or capacity reservation under concurrent approvals', async () => {
      const { service, repo } = createService();
      let reserved = 0;
      let membershipCreated = false;
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest());
      repo.findApproval.mockResolvedValue(null);
      repo.createApproval.mockImplementation(async (data: Record<string, unknown>) => ({
        id: `approval-${Math.random()}`,
        ...data,
      }));
      repo.listApprovalsForTeam.mockResolvedValue([
        { approverRole: 'member', decision: TeamApprovalDecision.APPROVE },
        { approverRole: 'supervisor', decision: TeamApprovalDecision.APPROVE },
      ]);
      repo.getCapacity.mockResolvedValue({ maxMembers: 5, reserved: 0 });
      repo.reserveCapacity.mockImplementation(async () => {
        if (reserved >= 1) {
          throw new ConflictException('Capacity already reserved');
        }
        reserved += 1;
        return { maxMembers: 5, reserved };
      });
      repo.createMembership.mockImplementation(async () => {
        if (membershipCreated) {
          throw new ConflictException('Membership already exists');
        }
        membershipCreated = true;
        return { id: 'membership-1', teamId: 'team-1', userId: MEMBER_ID };
      });
      repo.updateFormationRequestStatus.mockResolvedValue(
        makeFormationRequest({ status: TeamFormationRequestStatus.ACTIVE }),
      );

      const results = await Promise.allSettled([
        service.recordApproval(supervisorApproval as never),
        service.recordApproval(supervisorApproval as never),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
      expect(results.filter((r) => r.status === 'rejected').length).toBe(1);
      expect(reserved).toBe(1);
      expect(membershipCreated).toBe(true);
    });

    it('surfaces dependency failures during activation', async () => {
      const { service, repo } = createService();
      repo.findFormationRequestById.mockResolvedValue(makeFormationRequest());
      repo.findApproval.mockResolvedValue(null);
      repo.createApproval.mockResolvedValue({ id: 'approval-1' });
      repo.listApprovalsForTeam.mockResolvedValue([
        { approverRole: 'member', decision: TeamApprovalDecision.APPROVE },
        { approverRole: 'supervisor', decision: TeamApprovalDecision.APPROVE },
      ]);
      repo.getCapacity.mockRejectedValue(new Error('capacity service down'));

      await expect(service.recordApproval(supervisorApproval as never)).rejects.toThrow('capacity service down');
    });
  });

  describe('CAPSTONE-044: role definitions', () => {
    const validRole = {
      tenantId: TENANT_A,
      projectId: PROJECT_ID,
      name: ProjectTeamRole.RESEARCHER,
      displayName: 'Researcher',
      responsibilities: ['Conduct literature review', 'Design experiments'],
      permissionScopes: ['project:read', 'research:write'],
      actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: ['team:roles:manage'] },
    };

    it('creates a standard role definition', async () => {
      const { service, repo, audit } = createService();
      repo.findRoleDefinition.mockResolvedValue(null);
      repo.createRoleDefinition.mockImplementation(async (data: Record<string, unknown>) =>
        makeRoleDefinition({ ...data, isCustom: false }),
      );

      const result = await service.createRoleDefinition(validRole as never);

      expect(result.name).toBe(ProjectTeamRole.RESEARCHER);
      expect(result.responsibilities).toEqual(validRole.responsibilities);
      expect(result.permissionScopes).toEqual(validRole.permissionScopes);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team.role_definition.created', tenantId: TENANT_A }),
      );
    });

    it('supports custom roles with responsibilities and permission scopes', async () => {
      const { service, repo } = createService();
      repo.findRoleDefinition.mockResolvedValue(null);
      repo.createRoleDefinition.mockImplementation(async (data: Record<string, unknown>) =>
        makeRoleDefinition({ ...data, name: 'custom-role', isCustom: true }),
      );

      const result = await service.createRoleDefinition({
        ...validRole,
        name: 'custom-role',
        displayName: 'Custom Role',
        responsibilities: ['Custom responsibility'],
        permissionScopes: ['project:read'],
      } as never);

      expect(result.isCustom).toBe(true);
      expect(result.name).toBe('custom-role');
    });

    it('rejects invalid role definitions', async () => {
      const { service, repo } = createService();

      await expect(
        service.createRoleDefinition({ ...validRole, name: '' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createRoleDefinition({ ...validRole, responsibilities: [] } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createRoleDefinition({ ...validRole, permissionScopes: [] } as never),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(repo.createRoleDefinition).not.toHaveBeenCalled();
    });

    it('rejects duplicate role definitions', async () => {
      const { service, repo } = createService();
      repo.findRoleDefinition.mockResolvedValue(makeRoleDefinition());

      await expect(service.createRoleDefinition(validRole as never)).rejects.toBeInstanceOf(ConflictException);
      expect(repo.createRoleDefinition).not.toHaveBeenCalled();
    });

    it('rejects role management without permission', async () => {
      const { service, repo } = createService();

      await expect(
        service.createRoleDefinition({
          ...validRole,
          actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: [] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(repo.createRoleDefinition).not.toHaveBeenCalled();
    });

    it('enforces tenant boundaries for role definitions', async () => {
      const { service, repo } = createService();

      await expect(
        service.createRoleDefinition({
          ...validRole,
          actor: { userId: INITIATOR_ID, tenantId: TENANT_B, permissions: ['team:roles:manage'] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('is idempotent when creating the same role definition twice', async () => {
      const { service, repo } = createService();
      const existing = makeRoleDefinition();
      repo.findRoleDefinition.mockResolvedValue(existing);

      const result = await service.createRoleDefinition(validRole as never);

      expect(result).toEqual(existing);
      expect(repo.createRoleDefinition).not.toHaveBeenCalled();
    });

    it('surfaces dependency failures when persisting role definitions', async () => {
      const { service, repo } = createService();
      repo.findRoleDefinition.mockResolvedValue(null);
      repo.createRoleDefinition.mockRejectedValue(new Error('write failed'));

      await expect(service.createRoleDefinition(validRole as never)).rejects.toThrow('write failed');
    });
  });

  describe('authorization and privacy boundaries', () => {
    it('denies access by default when no permissions are provided', async () => {
      const { service } = createService();

      await expect(
        service.listFormationRequests({
          tenantId: TENANT_A,
          projectId: PROJECT_ID,
          actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: [] },
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('does not include private payloads in audit records', async () => {
      const { service, repo, audit } = createService();
      repo.findFormationRequestByIdempotencyKey.mockResolvedValue(null);
      repo.createFormationRequest.mockImplementation(async (data: Record<string, unknown>) =>
        makeFormationRequest(data),
      );

      await service.createFormationRequest({
        tenantId: TENANT_A,
        projectId: PROJECT_ID,
        initiatorId: INITIATOR_ID,
        title: 'Research Team Alpha',
        summary: 'Sensitive research summary',
        requestedRoles: [{ role: ProjectTeamRole.LEAD, count: 1, requiredSkills: ['leadership'] }],
        skillCoverage: ['data-analysis'],
        expiresAt: new Date('2026-12-18T12:00:00.000Z'),
        idempotencyKey: 'idem-1',
        actor: { userId: INITIATOR_ID, tenantId: TENANT_A, permissions: ['team:create'] },
      } as never);

      const auditPayload = JSON.stringify(audit.record.mock.calls[0][0]);
      expect(auditPayload).not.toContain('Sensitive research summary');
    });
  });
});