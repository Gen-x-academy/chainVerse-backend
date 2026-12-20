import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { TeamMembershipService } from './team-membership.service';
import { TeamMembershipRepository } from './team-membership.repository';
import { TeamRepository } from '../team/team.repository';
import { ProjectRepository } from '../project/project.repository';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notification/notification.service';
import { TeamMembershipRole, TeamMembershipStatus } from './team-membership.entity';
import { TeamMembershipErrorCode } from './team-membership.errors';

type MockRepository = Record<string, jest.Mock>;

const TENANT_ID = 'tenant-1';
const OTHER_TENANT_ID = 'tenant-2';
const TEAM_ID = 'team-1';
const ACTOR_ID = 'user-actor';
const OWNER_ID = 'user-owner';
const MEMBER_ID = 'user-member';
const SUBSTITUTE_ID = 'user-substitute';

const makeMembership = (overrides: Record<string, unknown> = {}) => ({
  id: 'membership-1',
  tenantId: TENANT_ID,
  teamId: TEAM_ID,
  userId: MEMBER_ID,
  role: TeamMembershipRole.MEMBER,
  status: TeamMembershipStatus.ACTIVE,
  effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
  effectiveTo: null,
  version: 1,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

const makeTeam = (overrides: Record<string, unknown> = {}) => ({
  id: TEAM_ID,
  tenantId: TENANT_ID,
  name: 'Capstone Team',
  ownerId: OWNER_ID,
  version: 1,
  ...overrides,
});

describe('TeamMembershipService', () => {
  let service: TeamMembershipService;
  let membershipRepo: MockRepository;
  let teamRepo: MockRepository;
  let projectRepo: MockRepository;
  let auditService: MockRepository;
  let notificationService: MockRepository;
  let eventEmitter: MockRepository;

  beforeEach(async () => {
    membershipRepo = {
      findById: jest.fn(),
      findByTeamAndUser: jest.fn(),
      findByTeam: jest.fn(),
      findActiveByTeam: jest.fn(),
      findActiveByUser: jest.fn(),
      findEffectiveAt: jest.fn(),
      findPendingEffective: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateWithVersion: jest.fn(),
      delete: jest.fn(),
      countActiveOwners: jest.fn(),
      findByIdempotencyKey: jest.fn(),
      saveIdempotencyRecord: jest.fn(),
      withTransaction: jest.fn(),
    };
    teamRepo = {
      findById: jest.fn(),
      update: jest.fn(),
    };
    projectRepo = {
      findByTeamId: jest.fn(),
      countActiveFundingReservations: jest.fn(),
      countOpenReviewAssignments: jest.fn(),
      reassignReviewAssignments: jest.fn(),
      transferFundingReservations: jest.fn(),
    };
    auditService = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    notificationService = {
      enqueue: jest.fn().mockResolvedValue(undefined),
    };
    eventEmitter = {
      emit: jest.fn(),
      emitAsync: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeamMembershipService,
        { provide: TeamMembershipRepository, useValue: membershipRepo },
        { provide: TeamRepository, useValue: teamRepo },
        { provide: ProjectRepository, useValue: projectRepo },
        { provide: AuditService, useValue: auditService },
        { provide: NotificationService, useValue: notificationService },
        { provide: EventEmitter2, useValue: eventEmitter },
      ],
    }).compile();

    service = module.get<TeamMembershipService>(TeamMembershipService);

    membershipRepo.withTransaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ membershipRepo, teamRepo, projectRepo }),
    );
    teamRepo.findById.mockResolvedValue(makeTeam());
    membershipRepo.findByTeamAndUser.mockResolvedValue(null);
    membershipRepo.findActiveByTeam.mockResolvedValue([makeMembership()]);
    membershipRepo.countActiveOwners.mockResolvedValue(2);
    projectRepo.findByTeamId.mockResolvedValue([]);
    projectRepo.countActiveFundingReservations.mockResolvedValue(0);
    projectRepo.countOpenReviewAssignments.mockResolvedValue(0);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('joinTeam', () => {
    const joinDto = {
      teamId: TEAM_ID,
      userId: MEMBER_ID,
      role: TeamMembershipRole.MEMBER,
      idempotencyKey: 'idem-join-1',
    };

    it('creates an active membership and records an audit entry without private payloads', async () => {
      const created = makeMembership();
      membershipRepo.findByIdempotencyKey.mockResolvedValue(null);
      membershipRepo.create.mockResolvedValue(created);

      const result = await service.joinTeam(TENANT_ID, ACTOR_ID, joinDto);

      expect(result).toEqual(expect.objectContaining({ id: created.id, userId: MEMBER_ID }));
      expect(membershipRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          teamId: TEAM_ID,
          userId: MEMBER_ID,
          role: TeamMembershipRole.MEMBER,
          status: TeamMembershipStatus.ACTIVE,
        }),
      );
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          action: 'team_membership.joined',
          actorId: ACTOR_ID,
          targetId: created.id,
        }),
      );
      const auditPayload = JSON.stringify(auditService.record.mock.calls[0][0]);
      expect(auditPayload).not.toMatch(/email|phone|address|ssn|token|secret/i);
      expect(notificationService.enqueue).toHaveBeenCalled();
    });

    it('replays the original result for a duplicate idempotency key', async () => {
      const existing = makeMembership({ id: 'membership-existing' });
      membershipRepo.findByIdempotencyKey.mockResolvedValue({
        key: joinDto.idempotencyKey,
        response: existing,
      });

      const result = await service.joinTeam(TENANT_ID, ACTOR_ID, joinDto);

      expect(result).toEqual(existing);
      expect(membershipRepo.create).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('rejects a duplicate active membership with a stable conflict error', async () => {
      membershipRepo.findByIdempotencyKey.mockResolvedValue(null);
      membershipRepo.findByTeamAndUser.mockResolvedValue(makeMembership());

      await expect(service.joinTeam(TENANT_ID, ACTOR_ID, joinDto)).rejects.toMatchObject({
        code: TeamMembershipErrorCode.ALREADY_MEMBER,
      });
      expect(membershipRepo.create).not.toHaveBeenCalled();
    });

    it('rejects joining a team in another tenant', async () => {
      teamRepo.findById.mockResolvedValue(makeTeam({ tenantId: OTHER_TENANT_ID }));

      await expect(service.joinTeam(TENANT_ID, ACTOR_ID, joinDto)).rejects.toBeInstanceOf(NotFoundException);
      expect(membershipRepo.create).not.toHaveBeenCalled();
    });

    it('rejects invalid role escalation by a non-owner actor', async () => {
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: OWNER_ID, role: TeamMembershipRole.OWNER }),
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.MEMBER }),
      ]);

      await expect(
        service.joinTeam(TENANT_ID, ACTOR_ID, { ...joinDto, role: TeamMembershipRole.OWNER }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects an invalid effective date range', async () => {
      await expect(
        service.joinTeam(TENANT_ID, ACTOR_ID, {
          ...joinDto,
          effectiveFrom: new Date('2026-06-01T00:00:00.000Z'),
          effectiveTo: new Date('2026-05-01T00:00:00.000Z'),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('handles concurrent duplicate joins by surfacing a conflict on unique violation', async () => {
      membershipRepo.findByIdempotencyKey.mockResolvedValue(null);
      membershipRepo.create.mockRejectedValue(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );

      await expect(service.joinTeam(TENANT_ID, ACTOR_ID, joinDto)).rejects.toMatchObject({
        code: TeamMembershipErrorCode.ALREADY_MEMBER,
      });
    });

    it('propagates dependency failures without recording audit or notifications', async () => {
      membershipRepo.findByIdempotencyKey.mockResolvedValue(null);
      membershipRepo.create.mockRejectedValue(new Error('db unavailable'));

      await expect(service.joinTeam(TENANT_ID, ACTOR_ID, joinDto)).rejects.toThrow('db unavailable');
      expect(auditService.record).not.toHaveBeenCalled();
      expect(notificationService.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('leaveTeam', () => {
    it('marks the membership as left and preserves history', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.updateWithVersion.mockResolvedValue({
        ...membership,
        status: TeamMembershipStatus.LEFT,
        effectiveTo: expect.any(Date),
        version: 2,
      });

      const result = await service.leaveTeam(TENANT_ID, MEMBER_ID, {
        membershipId: membership.id,
        expectedVersion: 1,
      });

      expect(result.status).toBe(TeamMembershipStatus.LEFT);
      expect(membershipRepo.updateWithVersion).toHaveBeenCalledWith(
        membership.id,
        1,
        expect.objectContaining({ status: TeamMembershipStatus.LEFT }),
      );
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team_membership.left' }),
      );
    });

    it('prevents the last owner from leaving', async () => {
      const membership = makeMembership({ userId: OWNER_ID, role: TeamMembershipRole.OWNER });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.countActiveOwners.mockResolvedValue(1);

      await expect(
        service.leaveTeam(TENANT_ID, OWNER_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.LAST_OWNER });
    });

    it('rejects leaving when funding reservations are still active', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      projectRepo.countActiveFundingReservations.mockResolvedValue(2);

      await expect(
        service.leaveTeam(TENANT_ID, MEMBER_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.ACTIVE_FUNDING_RESERVATIONS });
    });

    it('rejects leaving when open review assignments exist', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      projectRepo.countOpenReviewAssignments.mockResolvedValue(1);

      await expect(
        service.leaveTeam(TENANT_ID, MEMBER_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.OPEN_REVIEW_ASSIGNMENTS });
    });

    it('rejects a stale version with a conflict error', async () => {
      const membership = makeMembership({ version: 3 });
      membershipRepo.findById.mockResolvedValue(membership);

      await expect(
        service.leaveTeam(TENANT_ID, MEMBER_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(membershipRepo.updateWithVersion).not.toHaveBeenCalled();
    });

    it('rejects leaving a membership in another tenant', async () => {
      membershipRepo.findById.mockResolvedValue(makeMembership({ tenantId: OTHER_TENANT_ID }));

      await expect(
        service.leaveTeam(TENANT_ID, MEMBER_ID, { membershipId: 'membership-1', expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects a non-owner actor leaving on behalf of another user', async () => {
      membershipRepo.findById.mockResolvedValue(makeMembership({ userId: OWNER_ID }));
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.MEMBER }),
      ]);

      await expect(
        service.leaveTeam(TENANT_ID, ACTOR_ID, { membershipId: 'membership-1', expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('handles concurrent leave requests idempotently', async () => {
      const membership = makeMembership({ status: TeamMembershipStatus.LEFT, version: 2 });
      membershipRepo.findById.mockResolvedValue(membership);

      const result = await service.leaveTeam(TENANT_ID, MEMBER_ID, {
        membershipId: membership.id,
        expectedVersion: 2,
      });

      expect(result.status).toBe(TeamMembershipStatus.LEFT);
      expect(membershipRepo.updateWithVersion).not.toHaveBeenCalled();
    });
  });

  describe('removeMember', () => {
    it('allows an owner to remove a member and records audit', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      membershipRepo.updateWithVersion.mockResolvedValue({
        ...membership,
        status: TeamMembershipStatus.REMOVED,
        version: 2,
      });

      const result = await service.removeMember(TENANT_ID, ACTOR_ID, {
        membershipId: membership.id,
        expectedVersion: 1,
        reason: 'inactive',
      });

      expect(result.status).toBe(TeamMembershipStatus.REMOVED);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team_membership.removed' }),
      );
    });

    it('forbids a non-owner from removing a member', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.MEMBER }),
        membership,
      ]);

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('prevents removing the last owner', async () => {
      const membership = makeMembership({ userId: OWNER_ID, role: TeamMembershipRole.OWNER });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      membershipRepo.countActiveOwners.mockResolvedValue(1);

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.LAST_OWNER });
    });

    it('rejects removal when review history must be preserved', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      projectRepo.countOpenReviewAssignments.mockResolvedValue(3);

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.OPEN_REVIEW_ASSIGNMENTS });
    });

    it('rejects removal of a membership from another tenant', async () => {
      membershipRepo.findById.mockResolvedValue(makeMembership({ tenantId: OTHER_TENANT_ID }));

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: 'membership-1', expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('changeRole', () => {
    it('promotes a member to owner when actor is an owner', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      membershipRepo.updateWithVersion.mockResolvedValue({
        ...membership,
        role: TeamMembershipRole.OWNER,
        version: 2,
      });

      const result = await service.changeRole(TENANT_ID, ACTOR_ID, {
        membershipId: membership.id,
        role: TeamMembershipRole.OWNER,
        expectedVersion: 1,
      });

      expect(result.role).toBe(TeamMembershipRole.OWNER);
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team_membership.role_changed' }),
      );
    });

    it('rejects demoting the last owner', async () => {
      const membership = makeMembership({ userId: OWNER_ID, role: TeamMembershipRole.OWNER });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      membershipRepo.countActiveOwners.mockResolvedValue(1);

      await expect(
        service.changeRole(TENANT_ID, ACTOR_ID, {
          membershipId: membership.id,
          role: TeamMembershipRole.MEMBER,
          expectedVersion: 1,
        }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.LAST_OWNER });
    });

    it('rejects a stale version', async () => {
      const membership = makeMembership({ version: 5 });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);

      await expect(
        service.changeRole(TENANT_ID, ACTOR_ID, {
          membershipId: membership.id,
          role: TeamMembershipRole.OWNER,
          expectedVersion: 1,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects a role change to the same role as a no-op conflict', async () => {
      const membership = makeMembership({ role: TeamMembershipRole.MEMBER });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);

      await expect(
        service.changeRole(TENANT_ID, ACTOR_ID, {
          membershipId: membership.id,
          role: TeamMembershipRole.MEMBER,
          expectedVersion: 1,
        }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.NO_CHANGE });
    });
  });

  describe('substituteMember', () => {
    it('creates a replacement membership and ends the original effective-dated membership', async () => {
      const original = makeMembership({ userId: MEMBER_ID });
      membershipRepo.findById.mockResolvedValue(original);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        original,
      ]);
      membershipRepo.updateWithVersion.mockResolvedValue({
        ...original,
        status: TeamMembershipStatus.SUBSTITUTED,
        effectiveTo: new Date('2026-03-01T00:00:00.000Z'),
        version: 2,
      });
      membershipRepo.create.mockResolvedValue(
        makeMembership({ id: 'membership-2', userId: SUBSTITUTE_ID }),
      );

      const result = await service.substituteMember(TENANT_ID, ACTOR_ID, {
        membershipId: original.id,
        substituteUserId: SUBSTITUTE_ID,
        effectiveFrom: new Date('2026-03-01T00:00:00.000Z'),
        expectedVersion: 1,
      });

      expect(result).toEqual(expect.objectContaining({ userId: SUBSTITUTE_ID }));
      expect(membershipRepo.updateWithVersion).toHaveBeenCalledWith(
        original.id,
        1,
        expect.objectContaining({ status: TeamMembershipStatus.SUBSTITUTED }),
      );
      expect(membershipRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: SUBSTITUTE_ID, teamId: TEAM_ID }),
      );
      expect(auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'team_membership.substituted' }),
      );
    });

    it('rejects substitution when the substitute is already an active member', async () => {
      const original = makeMembership();
      membershipRepo.findById.mockResolvedValue(original);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        original,
        makeMembership({ id: 'membership-3', userId: SUBSTITUTE_ID }),
      ]);

      await expect(
        service.substituteMember(TENANT_ID, ACTOR_ID, {
          membershipId: original.id,
          substituteUserId: SUBSTITUTE_ID,
          effectiveFrom: new Date('2026-03-01T00:00:00.000Z'),
          expectedVersion: 1,
        }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.ALREADY_MEMBER });
    });

    it('rejects substitution when funding reservations are active on the original member', async () => {
      const original = makeMembership();
      membershipRepo.findById.mockResolvedValue(original);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        original,
      ]);
      projectRepo.countActiveFundingReservations.mockResolvedValue(1);

      await expect(
        service.substituteMember(TENANT_ID, ACTOR_ID, {
          membershipId: original.id,
          substituteUserId: SUBSTITUTE_ID,
          effectiveFrom: new Date('2026-03-01T00:00:00.000Z'),
          expectedVersion: 1,
        }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.ACTIVE_FUNDING_RESERVATIONS });
    });

    it('rejects substitution with an effective date in the past', async () => {
      const original = makeMembership();
      membershipRepo.findById.mockResolvedValue(original);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        original,
      ]);

      await expect(
        service.substituteMember(TENANT_ID, ACTOR_ID, {
          membershipId: original.id,
          substituteUserId: SUBSTITUTE_ID,
          effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
          expectedVersion: 1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects substitution of a membership in another tenant', async () => {
      membershipRepo.findById.mockResolvedValue(makeMembership({ tenantId: OTHER_TENANT_ID }));

      await expect(
        service.substituteMember(TENANT_ID, ACTOR_ID, {
          membershipId: 'membership-1',
          substituteUserId: SUBSTITUTE_ID,
          effectiveFrom: new Date('2026-03-01T00:00:00.000Z'),
          expectedVersion: 1,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('effective-dated transitions', () => {
    it('schedules a future role change without applying it immediately', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      membershipRepo.create.mockResolvedValue(
        makeMembership({ id: 'scheduled-1', status: TeamMembershipStatus.SCHEDULED }),
      );

      const result = await service.scheduleTransition(TENANT_ID, ACTOR_ID, {
        membershipId: membership.id,
        role: TeamMembershipRole.OWNER,
        effectiveFrom: new Date('2099-01-01T00:00:00.000Z'),
        expectedVersion: 1,
      });

      expect(result.status).toBe(TeamMembershipStatus.SCHEDULED);
      expect(membershipRepo.updateWithVersion).not.toHaveBeenCalled();
    });

    it('rejects scheduling a transition with a stale version', async () => {
      const membership = makeMembership({ version: 4 });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);

      await expect(
        service.scheduleTransition(TENANT_ID, ACTOR_ID, {
          membershipId: membership.id,
          role: TeamMembershipRole.OWNER,
          effectiveFrom: new Date('2099-01-01T00:00:00.000Z'),
          expectedVersion: 1,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('background reconciliation', () => {
    it('applies due scheduled transitions and is idempotent on replay', async () => {
      const scheduled = makeMembership({
        id: 'scheduled-1',
        status: TeamMembershipStatus.SCHEDULED,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        version: 1,
      });
      membershipRepo.findPendingEffective.mockResolvedValue([scheduled]);
      membershipRepo.updateWithVersion.mockResolvedValue({
        ...scheduled,
        status: TeamMembershipStatus.ACTIVE,
        version: 2,
      });

      const firstRun = await service.reconcileEffectiveMemberships(new Date('2026-02-01T00:00:00.000Z'));
      expect(firstRun.applied).toBe(1);
      expect(membershipRepo.updateWithVersion).toHaveBeenCalledTimes(1);

      membershipRepo.findPendingEffective.mockResolvedValue([]);
      const secondRun = await service.reconcileEffectiveMemberships(new Date('2026-02-01T00:00:00.000Z'));
      expect(secondRun.applied).toBe(0);
      expect(membershipRepo.updateWithVersion).toHaveBeenCalledTimes(1);
    });

    it('skips transitions that fail due to concurrent version changes', async () => {
      const scheduled = makeMembership({
        id: 'scheduled-1',
        status: TeamMembershipStatus.SCHEDULED,
        version: 1,
      });
      membershipRepo.findPendingEffective.mockResolvedValue([scheduled]);
      membershipRepo.updateWithVersion.mockRejectedValue(new ConflictException('stale version'));

      const result = await service.reconcileEffectiveMemberships(new Date('2026-02-01T00:00:00.000Z'));

      expect(result.applied).toBe(0);
      expect(result.skipped).toBe(1);
    });

    it('continues processing when one transition fails with a dependency error', async () => {
      const first = makeMembership({ id: 'scheduled-1', status: TeamMembershipStatus.SCHEDULED });
      const second = makeMembership({ id: 'scheduled-2', status: TeamMembershipStatus.SCHEDULED });
      membershipRepo.findPendingEffective.mockResolvedValue([first, second]);
      membershipRepo.updateWithVersion
        .mockRejectedValueOnce(new Error('transient db error'))
        .mockResolvedValueOnce({ ...second, status: TeamMembershipStatus.ACTIVE, version: 2 });

      const result = await service.reconcileEffectiveMemberships(new Date('2026-02-01T00:00:00.000Z'));

      expect(result.applied).toBe(1);
      expect(result.failed).toBe(1);
    });
  });

  describe('tenant isolation and authorization', () => {
    it('denies access to memberships from another tenant across all operations', async () => {
      membershipRepo.findById.mockResolvedValue(makeMembership({ tenantId: OTHER_TENANT_ID }));

      await expect(
        service.getMembership(TENANT_ID, ACTOR_ID, 'membership-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.leaveTeam(TENANT_ID, ACTOR_ID, { membershipId: 'membership-1', expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: 'membership-1', expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('denies by default when the actor has no active membership', async () => {
      membershipRepo.findActiveByTeam.mockResolvedValue([]);

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: 'membership-1', expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('scopes listing to the requesting tenant', async () => {
      membershipRepo.findByTeam.mockResolvedValue([makeMembership()]);

      await service.listMemberships(TENANT_ID, ACTOR_ID, TEAM_ID);

      expect(membershipRepo.findByTeam).toHaveBeenCalledWith(TEAM_ID, TENANT_ID);
    });
  });

  describe('ownership, funding, and review-history invariants', () => {
    it('keeps at least one owner after any membership change', async () => {
      const owner = makeMembership({ userId: OWNER_ID, role: TeamMembershipRole.OWNER });
      membershipRepo.findById.mockResolvedValue(owner);
      membershipRepo.findActiveByTeam.mockResolvedValue([owner]);
      membershipRepo.countActiveOwners.mockResolvedValue(1);

      await expect(
        service.leaveTeam(TENANT_ID, OWNER_ID, { membershipId: owner.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.LAST_OWNER });
    });

    it('blocks removal while funding reservations reference the member', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      projectRepo.countActiveFundingReservations.mockResolvedValue(1);

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.ACTIVE_FUNDING_RESERVATIONS });
    });

    it('preserves review history by rejecting removal with open assignments', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      projectRepo.countOpenReviewAssignments.mockResolvedValue(2);

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: membership.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ code: TeamMembershipErrorCode.OPEN_REVIEW_ASSIGNMENTS });
    });
  });

  describe('idempotency and concurrency', () => {
    it('does not duplicate notifications on retried join requests', async () => {
      const created = makeMembership();
      membershipRepo.findByIdempotencyKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ key: 'idem-join-1', response: created });
      membershipRepo.create.mockResolvedValue(created);

      const dto = {
        teamId: TEAM_ID,
        userId: MEMBER_ID,
        role: TeamMembershipRole.MEMBER,
        idempotencyKey: 'idem-join-1',
      };

      await service.joinTeam(TENANT_ID, ACTOR_ID, dto);
      await service.joinTeam(TENANT_ID, ACTOR_ID, dto);

      expect(membershipRepo.create).toHaveBeenCalledTimes(1);
      expect(notificationService.enqueue).toHaveBeenCalledTimes(1);
    });

    it('rejects concurrent role changes with conflicting versions', async () => {
      const membership = makeMembership({ version: 2 });
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);

      await expect(
        service.changeRole(TENANT_ID, ACTOR_ID, {
          membershipId: membership.id,
          role: TeamMembershipRole.OWNER,
          expectedVersion: 1,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('surfaces a conflict when the repository reports a version mismatch during update', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      membershipRepo.updateWithVersion.mockResolvedValue(null);

      await expect(
        service.changeRole(TENANT_ID, ACTOR_ID, {
          membershipId: membership.id,
          role: TeamMembershipRole.OWNER,
          expectedVersion: 1,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('dependency failures', () => {
    it('fails closed when the team repository is unavailable', async () => {
      teamRepo.findById.mockRejectedValue(new Error('team repo down'));

      await expect(
        service.joinTeam(TENANT_ID, ACTOR_ID, {
          teamId: TEAM_ID,
          userId: MEMBER_ID,
          role: TeamMembershipRole.MEMBER,
          idempotencyKey: 'idem-join-2',
        }),
      ).rejects.toThrow('team repo down');
      expect(membershipRepo.create).not.toHaveBeenCalled();
    });

    it('fails closed when the project repository is unavailable during removal', async () => {
      const membership = makeMembership();
      membershipRepo.findById.mockResolvedValue(membership);
      membershipRepo.findActiveByTeam.mockResolvedValue([
        makeMembership({ userId: ACTOR_ID, role: TeamMembershipRole.OWNER }),
        membership,
      ]);
      projectRepo.countActiveFundingReservations.mockRejectedValue(new Error('project repo down'));

      await expect(
        service.removeMember(TENANT_ID, ACTOR_ID, { membershipId: membership.id, expectedVersion: 1 }),