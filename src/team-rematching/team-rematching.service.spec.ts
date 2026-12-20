import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { DataSource, Repository, EntityManager } from 'typeorm';
import { BadRequestException, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';

import { TeamRematchingService } from './team-rematching.service';
import { TeamRematchingController } from './team-rematching.controller';
import { TeamRematchingRequest, RematchingRequestStatus } from './entities/team-rematching-request.entity';
import { RematchingInvitation, InvitationStatus } from './entities/rematching-invitation.entity';
import { ContinuityPlan } from './entities/continuity-plan.entity';
import { RematchingAuditLog } from './entities/rematching-audit-log.entity';
import { RematchingSweeper } from './team-rematching.sweeper';
import { RematchingPolicy } from './team-rematching.policy';
import { RematchingEvents } from './team-rematching.events';
import { TeamMembership } from '../teams/entities/team-membership.entity';
import { Team } from '../teams/entities/team.entity';
import { User } from '../users/entities/user.entity';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

type MockRepo<T> = Partial<Record<keyof Repository<T>, jest.Mock>>;

const createMockRepo = <T>(): MockRepo<T> => ({
  findOne: jest.fn(),
  find: jest.fn(),
  save: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  count: jest.fn(),
  createQueryBuilder: jest.fn(),
});

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

const COORDINATOR_A = { id: 'coord-a', tenantId: TENANT_A, roles: ['rematching_coordinator'] };
const COORDINATOR_B = { id: 'coord-b', tenantId: TENANT_B, roles: ['rematching_coordinator'] };
const MEMBER_A = { id: 'member-a', tenantId: TENANT_A, roles: ['member'] };
const MEMBER_B = { id: 'member-b', tenantId: TENANT_B, roles: ['member'] };
const SUCCESSOR_A = { id: 'successor-a', tenantId: TENANT_A, roles: ['member'] };
const ADMIN_A = { id: 'admin-a', tenantId: TENANT_A, roles: ['admin'] };

const makeRequest = (overrides: Partial<TeamRematchingRequest> = {}): TeamRematchingRequest =>
  ({
    id: 'req-1',
    tenantId: TENANT_A,
    teamId: 'team-1',
    requestedBy: MEMBER_A.id,
    departingMemberId: MEMBER_A.id,
    reason: 'departure',
    status: RematchingRequestStatus.PENDING,
    skillGaps: ['solidity'],
    version: 1,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }) as TeamRematchingRequest;

const makeInvitation = (overrides: Partial<RematchingInvitation> = {}): RematchingInvitation =>
  ({
    id: 'inv-1',
    tenantId: TENANT_A,
    requestId: 'req-1',
    teamId: 'team-1',
    inviteeId: SUCCESSOR_A.id,
    status: InvitationStatus.PENDING,
    expiresAt: new Date(Date.now() + 86_400_000),
    version: 1,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }) as RematchingInvitation;

describe('TeamRematchingService', () => {
  let service: TeamRematchingService;
  let requestRepo: MockRepo<TeamRematchingRequest>;
  let invitationRepo: MockRepo<RematchingInvitation>;
  let planRepo: MockRepo<ContinuityPlan>;
  let auditRepo: MockRepo<RematchingAuditLog>;
  let membershipRepo: MockRepo<TeamMembership>;
  let teamRepo: MockRepo<Team>;
  let userRepo: MockRepo<User>;
  let auditService: { record: jest.Mock };
  let notifications: { send: jest.Mock };
  let events: EventEmitter2;
  let dataSource: { transaction: jest.Mock };
  let policy: RematchingPolicy;

  beforeEach(async () => {
    requestRepo = createMockRepo<TeamRematchingRequest>();
    invitationRepo = createMockRepo<RematchingInvitation>();
    planRepo = createMockRepo<ContinuityPlan>();
    auditRepo = createMockRepo<RematchingAuditLog>();
    membershipRepo = createMockRepo<TeamMembership>();
    teamRepo = createMockRepo<Team>();
    userRepo = createMockRepo<User>();
    auditService = { record: jest.fn().mockResolvedValue(undefined) };
    notifications = { send: jest.fn().mockResolvedValue(undefined) };

    const manager: Partial<EntityManager> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === TeamRematchingRequest) return requestRepo;
        if (entity === RematchingInvitation) return invitationRepo;
        if (entity === ContinuityPlan) return planRepo;
        if (entity === RematchingAuditLog) return auditRepo;
        if (entity === TeamMembership) return membershipRepo;
        if (entity === Team) return teamRepo;
        if (entity === User) return userRepo;
        return createMockRepo<any>();
      }) as any,
    };

    dataSource = {
      transaction: jest.fn(async (cb: (m: EntityManager) => Promise<any>) => cb(manager as EntityManager)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeamRematchingService,
        RematchingPolicy,
        {
          provide: getRepositoryToken(TeamRematchingRequest),
          useValue: requestRepo,
        },
        {
          provide: getRepositoryToken(RematchingInvitation),
          useValue: invitationRepo,
        },
        {
          provide: getRepositoryToken(ContinuityPlan),
          useValue: planRepo,
        },
        {
          provide: getRepositoryToken(RematchingAuditLog),
          useValue: auditRepo,
        },
        {
          provide: getRepositoryToken(TeamMembership),
          useValue: membershipRepo,
        },
        {
          provide: getRepositoryToken(Team),
          useValue: teamRepo,
        },
        {
          provide: getRepositoryToken(User),
          useValue: userRepo,
        },
        {
          provide: DataSource,
          useValue: dataSource,
        },
        {
          provide: AuditService,
          useValue: auditService,
        },
        {
          provide: NotificationsService,
          useValue: notifications,
        },
        {
          provide: EventEmitter2,
          useValue: { emit: jest.fn(), emitAsync: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((key: string) => (key === 'rematching.invitationTtlHours' ? 48 : undefined)) },
        },
      ],
    }).compile();

    service = module.get(TeamRematchingService);
    policy = module.get(RematchingPolicy);
    events = module.get(EventEmitter2);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('createRequest', () => {
    it('creates a pending rematching request for a valid member in the same tenant', async () => {
      const dto = {
        teamId: 'team-1',
        departingMemberId: MEMBER_A.id,
        reason: 'departure',
        skillGaps: ['solidity'],
      };
      teamRepo.findOne!.mockResolvedValue({ id: 'team-1', tenantId: TENANT_A });
      membershipRepo.findOne!.mockResolvedValue({ id: 'm-1', teamId: 'team-1', userId: MEMBER_A.id, tenantId: TENANT_A });
      requestRepo.findOne!.mockResolvedValue(null);
      requestRepo.create!.mockImplementation((v: any) => ({ ...makeRequest(), ...v }));
      requestRepo.save!.mockImplementation(async (v: any) => ({ ...v, id: 'req-1' }));

      const result = await service.createRequest(MEMBER_A as any, dto as any);

      expect(result.status).toBe(RematchingRequestStatus.PENDING);
      expect(requestRepo.save).toHaveBeenCalledTimes(1);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'rematching.request.created',
          tenantId: TENANT_A,
          actorId: MEMBER_A.id,
          resourceId: 'req-1',
        }),
      );
    });

    it('rejects requests for a team outside the caller tenant', async () => {
      teamRepo.findOne!.mockResolvedValue({ id: 'team-1', tenantId: TENANT_B });

      await expect(
        service.createRequest(MEMBER_A as any, {
          teamId: 'team-1',
          departingMemberId: MEMBER_A.id,
          reason: 'departure',
          skillGaps: ['solidity'],
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(requestRepo.save).not.toHaveBeenCalled();
    });

    it('rejects duplicate active requests for the same team and departing member', async () => {
      teamRepo.findOne!.mockResolvedValue({ id: 'team-1', tenantId: TENANT_A });
      membershipRepo.findOne!.mockResolvedValue({ id: 'm-1', teamId: 'team-1', userId: MEMBER_A.id, tenantId: TENANT_A });
      requestRepo.findOne!.mockResolvedValue(makeRequest());

      await expect(
        service.createRequest(MEMBER_A as any, {
          teamId: 'team-1',
          departingMemberId: MEMBER_A.id,
          reason: 'departure',
          skillGaps: ['solidity'],
        } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects invalid input such as empty skill gaps', async () => {
      await expect(
        service.createRequest(MEMBER_A as any, {
          teamId: 'team-1',
          departingMemberId: MEMBER_A.id,
          reason: 'departure',
          skillGaps: [],
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('reviewRequest (coordinator)', () => {
    it('allows a coordinator in the same tenant to approve a pending request', async () => {
      const req = makeRequest();
      requestRepo.findOne!.mockResolvedValue(req);
      requestRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: RematchingRequestStatus.APPROVED }));

      const result = await service.reviewRequest(COORDINATOR_A as any, req.id, {
        decision: 'approve',
        note: 'approved',
      } as any);

      expect(result.status).toBe(RematchingRequestStatus.APPROVED);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'rematching.request.approved',
          tenantId: TENANT_A,
          actorId: COORDINATOR_A.id,
        }),
      );
    });

    it('denies a regular member from reviewing requests (deny-by-default)', async () => {
      const req = makeRequest();
      requestRepo.findOne!.mockResolvedValue(req);

      await expect(
        service.reviewRequest(MEMBER_A as any, req.id, { decision: 'approve' } as any),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(requestRepo.save).not.toHaveBeenCalled();
    });

    it('denies a coordinator from another tenant (tenant isolation)', async () => {
      const req = makeRequest({ tenantId: TENANT_A });
      requestRepo.findOne!.mockResolvedValue(req);

      await expect(
        service.reviewRequest(COORDINATOR_B as any, req.id, { decision: 'approve' } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects stale transitions from a terminal state', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.REJECTED });
      requestRepo.findOne!.mockResolvedValue(req);

      await expect(
        service.reviewRequest(COORDINATOR_A as any, req.id, { decision: 'approve' } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects concurrent review with stale version (optimistic lock)', async () => {
      const req = makeRequest({ version: 2 });
      requestRepo.findOne!.mockResolvedValue(req);
      requestRepo.save!.mockRejectedValue(new Error('OptimisticLockVersionMismatchError'));

      await expect(
        service.reviewRequest(COORDINATOR_A as any, req.id, { decision: 'approve', version: 1 } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('inviteSuccessor', () => {
    it('creates a pending invitation with expiry for an approved request', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      userRepo.findOne!.mockResolvedValue({ id: SUCCESSOR_A.id, tenantId: TENANT_A });
      invitationRepo.findOne!.mockResolvedValue(null);
      invitationRepo.create!.mockImplementation((v: any) => ({ ...makeInvitation(), ...v }));
      invitationRepo.save!.mockImplementation(async (v: any) => ({ ...v, id: 'inv-1' }));

      const result = await service.inviteSuccessor(COORDINATOR_A as any, req.id, {
        inviteeId: SUCCESSOR_A.id,
      } as any);

      expect(result.status).toBe(InvitationStatus.PENDING);
      expect(result.expiresAt).toBeInstanceOf(Date);
      expect(notifications.send).toHaveBeenCalledWith(
        expect.objectContaining({ userId: SUCCESSOR_A.id, type: 'rematching.invitation' }),
      );
    });

    it('rejects invitations for requests that are not approved', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.PENDING });
      requestRepo.findOne!.mockResolvedValue(req);

      await expect(
        service.inviteSuccessor(COORDINATOR_A as any, req.id, { inviteeId: SUCCESSOR_A.id } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects inviting a user from another tenant', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      userRepo.findOne!.mockResolvedValue({ id: MEMBER_B.id, tenantId: TENANT_B });

      await expect(
        service.inviteSuccessor(COORDINATOR_A as any, req.id, { inviteeId: MEMBER_B.id } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is idempotent for duplicate pending invitations to the same invitee', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      userRepo.findOne!.mockResolvedValue({ id: SUCCESSOR_A.id, tenantId: TENANT_A });
      invitationRepo.findOne!.mockResolvedValue(makeInvitation());

      const result = await service.inviteSuccessor(COORDINATOR_A as any, req.id, {
        inviteeId: SUCCESSOR_A.id,
      } as any);

      expect(result.id).toBe('inv-1');
      expect(invitationRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('respondToInvitation (consent)', () => {
    it('accepts an invitation and records consent', async () => {
      const inv = makeInvitation();
      invitationRepo.findOne!.mockResolvedValue(inv);
      invitationRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: InvitationStatus.ACCEPTED }));

      const result = await service.respondToInvitation(SUCCESSOR_A as any, inv.id, { accept: true } as any);

      expect(result.status).toBe(InvitationStatus.ACCEPTED);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'rematching.invitation.accepted',
          tenantId: TENANT_A,
          actorId: SUCCESSOR_A.id,
        }),
      );
    });

    it('rejects responses from a user other than the invitee', async () => {
      const inv = makeInvitation();
      invitationRepo.findOne!.mockResolvedValue(inv);

      await expect(
        service.respondToInvitation(MEMBER_A as any, inv.id, { accept: true } as any),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects responses to expired invitations', async () => {
      const inv = makeInvitation({ expiresAt: new Date(Date.now() - 1000) });
      invitationRepo.findOne!.mockResolvedValue(inv);

      await expect(
        service.respondToInvitation(SUCCESSOR_A as any, inv.id, { accept: true } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects responses to already-resolved invitations', async () => {
      const inv = makeInvitation({ status: InvitationStatus.DECLINED });
      invitationRepo.findOne!.mockResolvedValue(inv);

      await expect(
        service.respondToInvitation(SUCCESSOR_A as any, inv.id, { accept: true } as any),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('finalizeRematching (membership mutation)', () => {
    it('mutates membership exactly once under concurrent approvals', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      const inv = makeInvitation({ status: InvitationStatus.ACCEPTED });
      requestRepo.findOne!.mockResolvedValue(req);
      invitationRepo.findOne!.mockResolvedValue(inv);
      membershipRepo.findOne!.mockResolvedValue(null);
      membershipRepo.create!.mockImplementation((v: any) => ({ ...v, id: 'm-new' }));
      membershipRepo.save!.mockImplementation(async (v: any) => v);
      requestRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: RematchingRequestStatus.COMPLETED }));

      const [r1, r2] = await Promise.allSettled([
        service.finalizeRematching(COORDINATOR_A as any, req.id),
        service.finalizeRematching(COORDINATOR_A as any, req.id),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect(membershipRepo.save).toHaveBeenCalledTimes(1);
    });

    it('is idempotent when retried after completion', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.COMPLETED });
      requestRepo.findOne!.mockResolvedValue(req);

      const result = await service.finalizeRematching(COORDINATOR_A as any, req.id);

      expect(result.status).toBe(RematchingRequestStatus.COMPLETED);
      expect(membershipRepo.save).not.toHaveBeenCalled();
    });

    it('rejects finalization when no accepted invitation exists', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      invitationRepo.findOne!.mockResolvedValue(null);

      await expect(service.finalizeRematching(COORDINATOR_A as any, req.id)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rolls back membership mutation when transaction fails (dependency failure)', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      dataSource.transaction.mockRejectedValueOnce(new Error('DB connection lost'));

      await expect(service.finalizeRematching(COORDINATOR_A as any, req.id)).rejects.toThrow('DB connection lost');
      expect(membershipRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('continuity plan', () => {
    it('creates a continuity plan for an approved request', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      planRepo.findOne!.mockResolvedValue(null);
      planRepo.create!.mockImplementation((v: any) => ({ ...v, id: 'plan-1' }));
      planRepo.save!.mockImplementation(async (v: any) => v);

      const result = await service.upsertContinuityPlan(COORDINATOR_A as any, req.id, {
        handoverSteps: ['transfer docs', 'pair session'],
        knowledgeAssets: ['repo-access'],
      } as any);

      expect(result.id).toBe('plan-1');
      expect(planRepo.save).toHaveBeenCalledTimes(1);
    });

    it('rejects continuity plan updates from non-coordinators', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);

      await expect(
        service.upsertContinuityPlan(MEMBER_A as any, req.id, { handoverSteps: ['x'] } as any),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('audit payload minimization', () => {
    it('does not include private payloads in audit records', async () => {
      const req = makeRequest();
      requestRepo.findOne!.mockResolvedValue(req);
      requestRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: RematchingRequestStatus.APPROVED }));

      await service.reviewRequest(COORDINATOR_A as any, req.id, {
        decision: 'approve',
        note: 'private medical reason: confidential',
      } as any);

      const auditCall = auditService.record.mock.calls[0][0];
      expect(JSON.stringify(auditCall)).not.toContain('private medical reason');
      expect(auditCall).not.toHaveProperty('note');
    });
  });

  describe('authorization matrix', () => {
    it('denies admin without rematching role from reviewing requests', async () => {
      const req = makeRequest();
      requestRepo.findOne!.mockResolvedValue(req);

      await expect(
        service.reviewRequest(ADMIN_A as any, req.id, { decision: 'approve' } as any),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows coordinator to list requests only within their tenant', async () => {
      requestRepo.find!.mockResolvedValue([makeRequest()]);

      await service.listRequests(COORDINATOR_A as any, { status: RematchingRequestStatus.PENDING } as any);

      expect(requestRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ tenantId: TENANT_A }) }),
      );
    });
  });

  describe('dependency failures', () => {
    it('propagates notification failure without corrupting state', async () => {
      const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
      requestRepo.findOne!.mockResolvedValue(req);
      userRepo.findOne!.mockResolvedValue({ id: SUCCESSOR_A.id, tenantId: TENANT_A });
      invitationRepo.findOne!.mockResolvedValue(null);
      invitationRepo.create!.mockImplementation((v: any) => ({ ...makeInvitation(), ...v }));
      invitationRepo.save!.mockImplementation(async (v: any) => ({ ...v, id: 'inv-1' }));
      notifications.send.mockRejectedValueOnce(new Error('notification service down'));

      await expect(
        service.inviteSuccessor(COORDINATOR_A as any, req.id, { inviteeId: SUCCESSOR_A.id } as any),
      ).rejects.toThrow('notification service down');
      expect(invitationRepo.save).toHaveBeenCalledTimes(1);
    });

    it('handles audit service failure gracefully', async () => {
      const req = makeRequest();
      requestRepo.findOne!.mockResolvedValue(req);
      requestRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: RematchingRequestStatus.APPROVED }));
      auditService.record.mockRejectedValueOnce(new Error('audit down'));

      await expect(
        service.reviewRequest(COORDINATOR_A as any, req.id, { decision: 'approve' } as any),
      ).rejects.toThrow('audit down');
    });
  });
});

describe('RematchingSweeper', () => {
  let sweeper: RematchingSweeper;
  let invitationRepo: MockRepo<RematchingInvitation>;
  let requestRepo: MockRepo<TeamRematchingRequest>;
  let notifications: { send: jest.Mock };
  let auditService: { record: jest.Mock };

  beforeEach(async () => {
    invitationRepo = createMockRepo<RematchingInvitation>();
    requestRepo = createMockRepo<TeamRematchingRequest>();
    notifications = { send: jest.fn().mockResolvedValue(undefined) };
    auditService = { record: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RematchingSweeper,
        { provide: getRepositoryToken(RematchingInvitation), useValue: invitationRepo },
        { provide: getRepositoryToken(TeamRematchingRequest), useValue: requestRepo },
        { provide: NotificationsService, useValue: notifications },
        { provide: AuditService, useValue: auditService },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
      ],
    }).compile();

    sweeper = module.get(RematchingSweeper);
  });

  afterEach(() => jest.clearAllMocks());

  it('expires pending invitations past their expiry date', async () => {
    const expired = makeInvitation({ expiresAt: new Date(Date.now() - 60_000) });
    invitationRepo.find!.mockResolvedValue([expired]);
    invitationRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: InvitationStatus.EXPIRED }));

    const count = await sweeper.expireInvitations();

    expect(count).toBe(1);
    expect(invitationRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: InvitationStatus.EXPIRED }),
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rematching.invitation.expired' }),
    );
  });

  it('does not expire invitations that are still valid', async () => {
    invitationRepo.find!.mockResolvedValue([]);

    const count = await sweeper.expireInvitations();

    expect(count).toBe(0);
    expect(invitationRepo.save).not.toHaveBeenCalled();
  });

  it('sends follow-up reminders for requests awaiting successor response', async () => {
    const req = makeRequest({ status: RematchingRequestStatus.APPROVED });
    requestRepo.find!.mockResolvedValue([req]);
    invitationRepo.find!.mockResolvedValue([makeInvitation()]);

    const count = await sweeper.sendFollowUps();

    expect(count).toBe(1);
    expect(notifications.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'rematching.followup' }),
    );
  });

  it('is idempotent when run twice in the same window', async () => {
    const expired = makeInvitation({ expiresAt: new Date(Date.now() - 60_000) });
    invitationRepo.find!.mockResolvedValueOnce([expired]).mockResolvedValueOnce([]);
    invitationRepo.save!.mockImplementation(async (v: any) => ({ ...v, status: InvitationStatus.EXPIRED }));

    const first = await sweeper.expireInvitations();
    const second = await sweeper.expireInvitations();

    expect(first).toBe(1);
    expect(second).toBe(0);
    expect(invitationRepo.save).toHaveBeenCalledTimes(1);
  });

  it('continues processing when one invitation fails to save', async () => {
    const inv1 = makeInvitation({ id: 'inv-1', expiresAt: new Date(Date.now() - 60_000) });
    const inv2 = makeInvitation({ id: 'inv-2', expiresAt: new Date(Date.now() - 60_000) });
    invitationRepo.find!.mockResolvedValue([inv1, inv2]);
    invitationRepo.save!
      .mockRejectedValueOnce(new Error('transient db error'))
      .mockImplementation(async (v: any) => ({ ...v, status: InvitationStatus.EXPIRED }));

    const count = await sweeper.expireInvitations();

    expect(count).toBe(1);
  });
});

describe('TeamRematchingController (authorization)', () => {
  let controller: TeamRematchingController;
  let service: { createRequest: jest.Mock; reviewRequest: jest.Mock; listRequests: jest.Mock };

  beforeEach(async () => {
    service = {
      createRequest: jest.fn(),
      reviewRequest: jest.fn(),
      listRequests: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TeamRematchingController],
      providers: [{ provide: TeamRematchingService, useValue: service }],
    }).compile();

    controller = module.get(TeamRematchingController);
  });

  it('delegates create request to service with authenticated user', async () => {
    service.createRequest.mockResolvedValue(makeRequest());

    const result = await controller.createRequest(MEMBER_A as any, {
      teamId: 'team-1',
      departingMemberId: MEMBER_A.id,
      reason: 'departure',
      skillGaps: ['solidity'],
    } as any);

    expect(service.createRequest).toHaveBeenCalledWith(MEMBER_A, expect.any(Object));
    expect(result.id).toBe('req-1');
  });

  it('delegates review to service with authenticated coordinator', async () => {
    service.reviewRequest.mockResolvedValue(makeRequest({ status: RematchingRequestStatus.APPROVED }));

    const result = await controller.reviewRequest(COORDINATOR_A as any, 'req-1', {
      decision: 'approve',
    } as any);

    expect(service.reviewRequest).toHaveBeenCalledWith(COORDINATOR_A, 'req-1', expect.any(Object));
    expect(result.status).toBe(RematchingRequestStatus.APPROVED);
  });
});