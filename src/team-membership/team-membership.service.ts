import {
  Injectable,
  Logger,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, In, LessThanOrEqual } from 'typeorm';
import { createHash, randomUUID } from 'crypto';

import { TeamMembership, MembershipRole, MembershipStatus } from './entities/team-membership.entity';
import { TeamMembershipHistory } from './entities/team-membership-history.entity';
import { TeamMembershipAudit } from './entities/team-membership-audit.entity';
import { TeamMembershipIdempotency } from './entities/team-membership-idempotency.entity';
import { TeamMembershipNotification } from './entities/team-membership-notification.entity';
import { TeamMembershipEventPublisher } from './team-membership.events';
import { TeamMembershipMetrics } from './team-membership.metrics';
import { TeamMembershipNotifications } from './team-membership.notifications';
import { TeamMembershipLockService } from './team-membership.lock';
import {
  JoinTeamDto,
  LeaveTeamDto,
  RemoveMemberDto,
  ChangeRoleDto,
  SubstituteMemberDto,
  ListMembershipsQueryDto,
  MembershipResponseDto,
  MembershipHistoryResponseDto,
  EffectiveDateChangeDto,
} from './dto/team-membership.dto';

export interface RequestContext {
  tenantId: string;
  actorId: string;
  actorRoles?: string[];
  requestId?: string;
  ip?: string;
  userAgent?: string;
}

export interface IdempotentResult<T> {
  data: T;
  replayed: boolean;
}

const ROLE_RANK: Record<MembershipRole, number> = {
  [MembershipRole.OWNER]: 100,
  [MembershipRole.MANAGER]: 70,
  [MembershipRole.REVIEWER]: 50,
  [MembershipRole.FUNDER]: 50,
  [MembershipRole.MEMBER]: 30,
  [MembershipRole.GUEST]: 10,
};

const MAX_EFFECTIVE_DATE_DRIFT_MS = 1000 * 60 * 60 * 24 * 365 * 2; // 2 years

@Injectable()
export class TeamMembershipService {
  private readonly logger = new Logger(TeamMembershipService.name);

  constructor(
    @InjectRepository(TeamMembership)
    private readonly membershipRepo: Repository<TeamMembership>,
    @InjectRepository(TeamMembershipHistory)
    private readonly historyRepo: Repository<TeamMembershipHistory>,
    @InjectRepository(TeamMembershipAudit)
    private readonly auditRepo: Repository<TeamMembershipAudit>,
    @InjectRepository(TeamMembershipIdempotency)
    private readonly idempotencyRepo: Repository<TeamMembershipIdempotency>,
    @InjectRepository(TeamMembershipNotification)
    private readonly notificationRepo: Repository<TeamMembershipNotification>,
    private readonly dataSource: DataSource,
    private readonly lockService: TeamMembershipLockService,
    private readonly events: TeamMembershipEventPublisher,
    private readonly metrics: TeamMembershipMetrics,
    private readonly notifications: TeamMembershipNotifications,
    @Optional() private readonly clock: { now(): Date } = { now: () => new Date() },
  ) {}

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  async joinTeam(
    teamId: string,
    dto: JoinTeamDto,
    ctx: RequestContext,
  ): Promise<IdempotentResult<MembershipResponseDto>> {
    return this.executeIdempotent(
      ctx,
      'join',
      { teamId, ...dto },
      dto.idempotencyKey,
      async (manager) => {
        const now = this.clock.now();
        const effectiveFrom = this.resolveEffectiveDate(dto.effectiveFrom, now);

        const existing = await manager.findOne(TeamMembership, {
          where: { tenantId: ctx.tenantId, teamId, userId: dto.userId },
        });

        if (existing) {
          if (existing.status === MembershipStatus.ACTIVE || existing.status === MembershipStatus.SCHEDULED) {
            throw new ConflictException({
              code: 'MEMBERSHIP_ALREADY_EXISTS',
              message: 'User is already a member of this team.',
            });
          }
          if (existing.status === MembershipStatus.REMOVED && !dto.allowRejoin) {
            throw new ForbiddenException({
              code: 'MEMBERSHIP_REJOIN_NOT_ALLOWED',
              message: 'Removed members cannot rejoin without explicit approval.',
            });
          }
          // Reactivate existing record
          const previous = this.snapshot(existing);
          existing.status = effectiveFrom > now ? MembershipStatus.SCHEDULED : MembershipStatus.ACTIVE;
          existing.role = dto.role ?? MembershipRole.MEMBER;
          existing.effectiveFrom = effectiveFrom;
          existing.effectiveTo = null;
          existing.version = existing.version + 1;
          existing.updatedBy = ctx.actorId;
          existing.updatedAt = now;
          const saved = await manager.save(TeamMembership, existing);
          await this.recordHistory(manager, saved, 'REJOIN', previous, ctx, dto.reason);
          await this.recordAudit(manager, saved, 'MEMBERSHIP_REJOINED', ctx, { role: saved.role });
          return this.toResponse(saved);
        }

        const membership = manager.create(TeamMembership, {
          id: randomUUID(),
          tenantId: ctx.tenantId,
          teamId,
          userId: dto.userId,
          role: dto.role ?? MembershipRole.MEMBER,
          status: effectiveFrom > now ? MembershipStatus.SCHEDULED : MembershipStatus.ACTIVE,
          effectiveFrom,
          effectiveTo: null,
          version: 1,
          createdBy: ctx.actorId,
          updatedBy: ctx.actorId,
          createdAt: now,
          updatedAt: now,
        });

        const saved = await manager.save(TeamMembership, membership);
        await this.recordHistory(manager, saved, 'JOIN', null, ctx, dto.reason);
        await this.recordAudit(manager, saved, 'MEMBERSHIP_CREATED', ctx, { role: saved.role });
        await this.enqueueNotification(manager, saved, 'MEMBERSHIP_JOINED', ctx);
        return this.toResponse(saved);
      },
      (result) => {
        this.metrics.increment('team_membership.join', { tenant: ctx.tenantId });
        this.events.publish('team.membership.joined', {
          tenantId: ctx.tenantId,
          teamId,
          userId: result.userId,
          role: result.role,
          membershipId: result.id,
        });
      },
    );
  }

  async leaveTeam(
    teamId: string,
    dto: LeaveTeamDto,
    ctx: RequestContext,
  ): Promise<IdempotentResult<MembershipResponseDto>> {
    return this.executeIdempotent(
      ctx,
      'leave',
      { teamId, ...dto },
      dto.idempotencyKey,
      async (manager) => {
        const now = this.clock.now();
        const membership = await this.requireMembership(manager, ctx.tenantId, teamId, dto.userId);
        this.assertVersion(membership, dto.expectedVersion);
        this.assertActive(membership);

        if (membership.role === MembershipRole.OWNER) {
          await this.assertNotLastOwner(manager, ctx.tenantId, teamId, membership.userId);
        }
        await this.assertNoActiveFundingResponsibility(manager, membership);

        const effectiveTo = this.resolveEffectiveDate(dto.effectiveTo, now);
        const previous = this.snapshot(membership);

        if (effectiveTo > now) {
          membership.status = MembershipStatus.PENDING_LEAVE;
          membership.effectiveTo = effectiveTo;
        } else {
          membership.status = MembershipStatus.LEFT;
          membership.effectiveTo = now;
        }
        membership.version = membership.version + 1;
        membership.updatedBy = ctx.actorId;
        membership.updatedAt = now;

        const saved = await manager.save(TeamMembership, membership);
        await this.recordHistory(manager, saved, 'LEAVE', previous, ctx, dto.reason);
        await this.recordAudit(manager, saved, 'MEMBERSHIP_LEFT', ctx, {
          effectiveTo: saved.effectiveTo?.toISOString(),
        });
        await this.enqueueNotification(manager, saved, 'MEMBERSHIP_LEFT', ctx);
        return this.toResponse(saved);
      },
      (result) => {
        this.metrics.increment('team_membership.leave', { tenant: ctx.tenantId });
        this.events.publish('team.membership.left', {
          tenantId: ctx.tenantId,
          teamId,
          userId: result.userId,
          membershipId: result.id,
        });
      },
    );
  }

  async removeMember(
    teamId: string,
    dto: RemoveMemberDto,
    ctx: RequestContext,
  ): Promise<IdempotentResult<MembershipResponseDto>> {
    return this.executeIdempotent(
      ctx,
      'remove',
      { teamId, ...dto },
      dto.idempotencyKey,
      async (manager) => {
        const now = this.clock.now();
        const membership = await this.requireMembership(manager, ctx.tenantId, teamId, dto.userId);
        this.assertVersion(membership, dto.expectedVersion);
        this.assertActive(membership);

        if (membership.userId === ctx.actorId) {
          throw new BadRequestException({
            code: 'CANNOT_REMOVE_SELF',
            message: 'Use the leave endpoint to remove yourself from the team.',
          });
        }

        if (membership.role === MembershipRole.OWNER) {
          await this.assertNotLastOwner(manager, ctx.tenantId, teamId, membership.userId);
        }
        await this.assertNoActiveFundingResponsibility(manager, membership);
        await this.assertNotHistoricalReviewer(manager, membership);

        const effectiveTo = this.resolveEffectiveDate(dto.effectiveTo, now);
        const previous = this.snapshot(membership);

        if (effectiveTo > now) {
          membership.status = MembershipStatus.PENDING_REMOVAL;
          membership.effectiveTo = effectiveTo;
        } else {
          membership.status = MembershipStatus.REMOVED;
          membership.effectiveTo = now;
        }
        membership.version = membership.version + 1;
        membership.updatedBy = ctx.actorId;
        membership.updatedAt = now;

        const saved = await manager.save(TeamMembership, membership);
        await this.recordHistory(manager, saved, 'REMOVE', previous, ctx, dto.reason);
        await this.recordAudit(manager, saved, 'MEMBERSHIP_REMOVED', ctx, {
          effectiveTo: saved.effectiveTo?.toISOString(),
        });
        await this.enqueueNotification(manager, saved, 'MEMBERSHIP_REMOVED', ctx);
        return this.toResponse(saved);
      },
      (result) => {
        this.metrics.increment('team_membership.remove', { tenant: ctx.tenantId });
        this.events.publish('team.membership.removed', {
          tenantId: ctx.tenantId,
          teamId,
          userId: result.userId,
          membershipId: result.id,
        });
      },
    );
  }

  async changeRole(
    teamId: string,
    dto: ChangeRoleDto,
    ctx: RequestContext,
  ): Promise<IdempotentResult<MembershipResponseDto>> {
    return this.executeIdempotent(
      ctx,
      'change_role',
      { teamId, ...dto },
      dto.idempotencyKey,
      async (manager) => {
        const now = this.clock.now();
        const membership = await this.requireMembership(manager, ctx.tenantId, teamId, dto.userId);
        this.assertVersion(membership, dto.expectedVersion);
        this.assertActive(membership);

        if (membership.role === dto.role) {
          throw new BadRequestException({
            code: 'ROLE_UNCHANGED',
            message: 'The requested role is identical to the current role.',
          });
        }

        if (membership.role === MembershipRole.OWNER && dto.role !== MembershipRole.OWNER) {
          await this.assertNotLastOwner(manager, ctx.tenantId, teamId, membership.userId);
        }

        if (membership.role === MembershipRole.FUNDER && dto.role !== MembershipRole.FUNDER) {
          await this.assertNoActiveFundingResponsibility(manager, membership);
        }

        if (membership.role === MembershipRole.REVIEWER && dto.role !== MembershipRole.REVIEWER) {
          await this.assertNotHistoricalReviewer(manager, membership);
        }

        const effectiveFrom = this.resolveEffectiveDate(dto.effectiveFrom, now);
        const previous = this.snapshot(membership);

        if (effectiveFrom > now) {
          membership.pendingRole = dto.role;
          membership.pendingRoleEffectiveFrom = effectiveFrom;
        } else {
          membership.role = dto.role;
        }
        membership.version = membership.version + 1;
        membership.updatedBy = ctx.actorId;
        membership.updatedAt = now;

        const saved = await manager.save(TeamMembership, membership);
        await this.recordHistory(manager, saved, 'ROLE_CHANGE', previous, ctx, dto.reason);
        await this.recordAudit(manager, saved, 'MEMBERSHIP_ROLE_CHANGED', ctx, {
          from: previous.role,
          to: dto.role,
          effectiveFrom: effectiveFrom.toISOString(),
        });
        await this.enqueueNotification(manager, saved, 'MEMBERSHIP_ROLE_CHANGED', ctx);
        return this.toResponse(saved);
      },
      (result) => {
        this.metrics.increment('team_membership.role_change', { tenant: ctx.tenantId });
        this.events.publish('team.membership.role_changed', {
          tenantId: ctx.tenantId,
          teamId,
          userId: result.userId,
          role: result.role,
          membershipId: result.id,
        });
      },
    );
  }

  async substituteMember(
    teamId: string,
    dto: SubstituteMemberDto,
    ctx: RequestContext,
  ): Promise<IdempotentResult<MembershipResponseDto>> {
    return this.executeIdempotent(
      ctx,
      'substitute',
      { teamId, ...dto },
      dto.idempotencyKey,
      async (manager) => {
        const now = this.clock.now();
        const outgoing = await this.requireMembership(manager, ctx.tenantId, teamId, dto.outgoingUserId);
        this.assertVersion(outgoing, dto.expectedVersion);
        this.assertActive(outgoing);

        if (dto.outgoingUserId === dto.incomingUserId) {
          throw new BadRequestException({
            code: 'SELF_SUBSTITUTION',
            message: 'A member cannot be substituted with themselves.',
          });
        }

        if (outgoing.role === MembershipRole.OWNER) {
          await this.assertNotLastOwner(manager, ctx.tenantId, teamId, outgoing.userId);
        }

        const effectiveFrom = this.resolveEffectiveDate(dto.effectiveFrom, now);
        const effectiveTo = this.resolveEffectiveDate(dto.effectiveTo, now);
        if (effectiveTo <= effectiveFrom) {
          throw new BadRequestException({
            code: 'INVALID_SUBSTITUTION_WINDOW',
            message: 'effectiveTo must be after effectiveFrom.',
          });
        }

        const incomingExisting = await manager.findOne(TeamMembership, {
          where: { tenantId: ctx.tenantId, teamId, userId: dto.incomingUserId },
        });
        if (
          incomingExisting &&
          (incomingExisting.status === MembershipStatus.ACTIVE ||
            incomingExisting.status === MembershipStatus.SCHEDULED)
        ) {
          throw new ConflictException({
            code: 'INCOMING_MEMBER_ALREADY_ACTIVE',
            message: 'The incoming member already has an active or scheduled membership.',
          });
        }

        const previousOutgoing = this.snapshot(outgoing);
        outgoing.status = MembershipStatus.PENDING_SUBSTITUTION;
        outgoing.effectiveTo = effectiveFrom;
        outgoing.substitutedByUserId = dto.incomingUserId;
        outgoing.version = outgoing.version + 1;
        outgoing.updatedBy = ctx.actorId;
        outgoing.updatedAt = now;
        const savedOutgoing = await manager.save(TeamMembership, outgoing);

        let incoming: TeamMembership;
        if (incomingExisting) {
          incomingExisting.status = MembershipStatus.SCHEDULED;
          incomingExisting.role = outgoing.role;
          incomingExisting.effectiveFrom = effectiveFrom;
          incomingExisting.effectiveTo = effectiveTo;
          incomingExisting.substitutedForUserId = outgoing.userId;
          incomingExisting.version = incomingExisting.version + 1;
          incomingExisting.updatedBy = ctx.actorId;
          incomingExisting.updatedAt = now;
          incoming = await manager.save(TeamMembership, incomingExisting);
        } else {
          incoming = await manager.save(
            TeamMembership,
            manager.create(TeamMembership, {
              id: randomUUID(),
              tenantId: ctx.tenantId,
              teamId,
              userId: dto.incomingUserId,
              role: outgoing.role,
              status: MembershipStatus.SCHEDULED,
              effectiveFrom,
              effectiveTo,
              substitutedForUserId: outgoing.userId,
              version: 1,
              createdBy: ctx.actorId,
              updatedBy: ctx.actorId,
              createdAt: now,
              updatedAt: now,
            }),
          );
        }

        await this.recordHistory(manager, savedOutgoing, 'SUBSTITUTION_OUT', previousOutgoing, ctx, dto.reason);
        await this.recordHistory(manager, incoming, 'SUBSTITUTION_IN', null, ctx, dto.reason);
        await this.recordAudit(manager, savedOutgoing, 'MEMBERSHIP_SUBSTITUTED', ctx, {
          incomingUserId: dto.incomingUserId,
          effectiveFrom: effectiveFrom.toISOString(),
          effectiveTo: effectiveTo.toISOString(),
        });
        await this.enqueueNotification(manager, savedOutgoing, 'MEMBERSHIP_SUBSTITUTED', ctx);
        await this.enqueueNotification(manager, incoming, 'MEMBERSHIP_SUBSTITUTION_START', ctx);
        return this.toResponse(incoming);
      },
      (result) => {
        this.metrics.increment('team_membership.substitute', { tenant: ctx.tenantId });
        this.events.publish('team.membership.substituted', {
          tenantId: ctx.tenantId,
          teamId,
          outgoingUserId: dto.outgoingUserId,
          incomingUserId: dto.incomingUserId,
          membershipId: result.id,
        });
      },
    );
  }

  async scheduleEffectiveDateChange(
    teamId: string,
    dto: EffectiveDateChangeDto,
    ctx: RequestContext,
  ): Promise<IdempotentResult<MembershipResponseDto>> {
    return this.executeIdempotent(
      ctx,
      'effective_date',
      { teamId, ...dto },
      dto.idempotencyKey,
      async (manager) => {
        const now = this.clock.now();
        const membership = await this.requireMembership(manager, ctx.tenantId, teamId, dto.userId);
        this.assertVersion(membership, dto.expectedVersion);
        this.assertActive(membership);

        const effectiveFrom = dto.effectiveFrom
          ? this.resolveEffectiveDate(dto.effectiveFrom, now)
          : membership.effectiveFrom;
        const effectiveTo = dto.effectiveTo
          ? this.resolveEffectiveDate(dto.effectiveTo, now)
          : membership.effectiveTo;

        if (effectiveTo && effectiveTo <= effectiveFrom) {
          throw new BadRequestException({
            code: 'INVALID_EFFECTIVE_WINDOW',
            message: 'effectiveTo must be after effectiveFrom.',
          });
        }

        const previous = this.snapshot(membership);
        membership.effectiveFrom = effectiveFrom;
        membership.effectiveTo = effectiveTo;
        membership.version = membership.version + 1;
        membership.updatedBy = ctx.actorId;
        membership.updatedAt = now;

        const saved = await manager.save(TeamMembership, membership);
        await this.recordHistory(manager, saved, 'EFFECTIVE_DATE_CHANGE', previous, ctx, dto.reason);
        await this.recordAudit(manager, saved, 'MEMBERSHIP_EFFECTIVE_DATE_CHANGED', ctx, {
          effectiveFrom: effectiveFrom.toISOString(),
          effectiveTo: effectiveTo?.toISOString() ?? null,
        });
        return this.toResponse(saved);
      },
      (result) => {
        this.metrics.increment('team_membership.effective_date_change', { tenant: ctx.tenantId });
        this.events.publish('team.membership.effective_date_changed', {
          tenantId: ctx.tenantId,
          teamId,
          userId: result.userId,
          membershipId: result.id,
        });
      },
    );
  }

  async getMembership(
    teamId: string,
    userId: string,
    ctx: RequestContext,
  ): Promise<MembershipResponseDto> {
    const membership = await this.membershipRepo.findOne({
      where: { tenantId: ctx.tenantId, teamId, userId },
    });
    if (!membership) {
      throw new NotFoundException({
        code: 'MEMBERSHIP_NOT_FOUND',
        message: 'Membership not found.',
      });
    }
    return this.toResponse(membership);
  }

  async listMemberships(
    teamId: string,
    query: ListMembershipsQueryDto,
    ctx: RequestContext,
  ): Promise<{ items: MembershipResponseDto[]; total: number; nextCursor?: string }> {
    const qb = this.membershipRepo
      .createQueryBuilder('m')
      .where('m.tenantId = :tenantId', { tenantId: ctx.tenantId })
      .andWhere('m.teamId = :teamId', { teamId });

    if (query.status) {
      qb.andWhere('m.status = :status', { status: query.status });
    }
    if (query.role) {
      qb.andWhere('m.role = :role', { role: query.role });
    }
    if (query.userId) {
      qb.andWhere('m.userId = :userId', { userId: query.userId });
    }
    if (query.asOf) {
      const asOf = new Date(query.asOf);
      qb.andWhere('m.effectiveFrom <= :asOf', { asOf }).andWhere(
        '(m.effectiveTo IS NULL OR m.effectiveTo > :asOf)',
        { asOf },
      );
    }

    const limit = Math.min(query.limit ?? 50, 200);
    qb.orderBy('m.createdAt', 'DESC').take(limit + 1);

    const rows = await qb.getMany();
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map((m) => this.toResponse(m));

    return {
      items,
      total: items.length,
      nextCursor: hasMore ? items[items.length - 1].id : undefined,
    };
  }

  async getHistory(
    teamId: string,
    userId: string,
    ctx: RequestContext,
  ): Promise<MembershipHistoryResponseDto[]> {
    const membership = await this.membershipRepo.findOne({
      where: { tenantId: ctx.tenantId, teamId, userId },
    });
    if (!membership) {
      throw new NotFoundException({
        code: 'MEMBERSHIP_NOT_FOUND',
        message: 'Membership not found.',
      });
    }
    const rows = await this.historyRepo.find({
      where: { tenantId: ctx.tenantId, membershipId: membership.id },
      order: { createdAt: 'ASC' },
    });
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      fromRole: r.fromRole,
      toRole: r.toRole,
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      reason: r.reason,
      actorId: r.actorId,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // ---------------------------------------------------------------------------
  // Background reconciliation
  // ---------------------------------------------------------------------------

  async reconcileScheduledTransitions(batchSize = 200): Promise<{ processed: number; failed: number }> {
    const now = this.clock.now();
    let processed = 0;
    let failed = 0;

    const due = await this.membershipRepo.find({
      where: [
        { status: MembershipStatus.SCHEDULED, effectiveFrom: LessThanOrEqual(now) },
        { status: MembershipStatus.PENDING_LEAVE, effectiveTo: LessThanOrEqual(now) },
        { status: MembershipStatus.PENDING_REMOVAL, effectiveTo: LessThanOrEqual(now) },
        { status: MembershipStatus.PENDING_SUBSTITUTION, effectiveTo: LessThanOrEqual(now) },
      ],
      take: batchSize,
      order: { updatedAt: 'ASC' },
    });

    for (const candidate of due) {
      try {
        await this.lockService.withTeamLock(candidate.tenantId, candidate.teamId, async () => {
          await this.dataSource.transaction(async (manager) => {
            const fresh = await manager.findOne(TeamMembership, {
              where: { id: candidate.id, tenantId: candidate.tenantId },
            });
            if (!fresh) return;

            const current = this.clock.now();
            const previous = this.snapshot(fresh);

            if (fresh.status === MembershipStatus.SCHEDULED && fresh.effectiveFrom <= current) {
              fresh.status = MembershipStatus.ACTIVE;
              fresh.version = fresh.version + 1;
              fresh.updatedAt = current;
              await manager.save(TeamMembership, fresh);
              await this.recordHistory(manager, fresh, 'ACTIVATE', previous, this.systemContext(fresh.tenantId), 'Scheduled activation');
              await this.recordAudit(manager, fresh, 'MEMBERSHIP_ACTIVATED', this.systemContext(fresh.tenantId), {});
              await this.enqueueNotification(manager, fresh, 'MEMBERSHIP_ACTIVATED', this.systemContext(fresh.tenantId));
              this.events.publish('team.membership.activated', {
                tenantId: fresh.tenantId,
                teamId: fresh.teamId,
                userId: fresh.userId,
                membershipId: fresh.id,
              });
            } else if (
              (fresh.status === MembershipStatus.PENDING_LEAVE ||
                fresh.status === MembershipStatus.PENDING_REMOVAL ||
                fresh.status === MembershipStatus.PENDING_SUBSTITUTION) &&
              fresh.effectiveTo &&
              fresh.effectiveTo <= current
            ) {
              const nextStatus =
                fresh.status === MembershipStatus.PENDING_LEAVE
                  ? MembershipStatus.LEFT
                  : fresh.status === MembershipStatus.PENDING_REMOVAL
                    ? MembershipStatus.REMOVED
                    : MembershipStatus.SUBSTITUTED;
              fresh.status = nextStatus;
              fresh.version = fresh.version + 1;
              fresh.updatedAt = current;
              await manager.save(TeamMembership, fresh);
              await this.recordHistory(manager, fresh, 'EXPIRE', previous, this.systemContext(fresh.tenantId), 'Scheduled transition');
              await this.recordAudit(manager, fresh, 'MEMBERSHIP_TRANSITIONED', this.systemContext(fresh.tenantId), {
                status: nextStatus,
              });
              await this.enqueueNotification(manager, fresh, 'MEMBERSHIP_TRANSITIONED', this.systemContext(fresh.tenantId));
              this.events.publish('team.membership.transitioned', {
                tenantId: fresh.tenantId,
                teamId: fresh.teamId,
                userId: fresh.userId,
                membershipId: fresh.id,
                status: nextStatus,
              });
            }

            if (fresh.pendingRole && fresh.pendingRoleEffectiveFrom && fresh.pendingRoleEffectiveFrom <= current) {
              const prevRole = fresh.role;
              fresh.role = fresh.pendingRole;
              fresh.pendingRole = null;
              fresh.pendingRoleEffectiveFrom = null;
              fresh.version = fresh.version + 1;
              fresh.updatedAt = current;
              await manager.save(TeamMembership, fresh);
              await this.recordHistory(manager, fresh, 'ROLE_CHANGE_APPLIED', previous, this.systemContext(fresh.tenantId), 'Scheduled role change');
              await this.recordAudit(manager, fresh, 'MEMBERSHIP_ROLE_CHANGE_APPLIED', this.systemContext(fresh.tenantId), {
                from: prevRole,
                to: fresh.role,
              });
              this.events.publish('team.membership.role_changed', {
                tenantId: fresh.tenantId,
                teamId: fresh.teamId,
                userId: fresh.userId,
                role: fresh.role,
                membershipId: fresh.id,
              });
            }
          });
        });
        processed += 1;
      } catch (err) {
        failed += 1;
        this.logger.error(
          `Failed to reconcile membership ${candidate.id}: ${(err as Error).message}`,
        );
        this.metrics.increment('team_membership.reconcile_failure', { tenant: candidate.tenantId });
      }
    }

    this.metrics.gauge('team_membership.reconcile_processed', processed);
    return { processed, failed };
  }

  async processPendingNotifications(batchSize = 100): Promise<{ sent: number; failed: number }> {
    const pending = await this.notificationRepo.find({
      where: { status: 'PENDING' },
      take: batchSize,
      order: { createdAt: 'ASC' },
    });

    let sent = 0;
    let failed = 0;

    for (const notification of pending) {
      try {
        await this.notifications.dispatch({
          id: notification.id,
          tenantId: notification.tenantId,
          teamId: notification.teamId,
          userId: notification.userId,
          type: notification.type,
          payload: notification.payload,
        });
        notification.status = 'SENT';
        notification.sentAt = this.clock.now();
        await this.notificationRepo.save(notification);
        sent += 1;
      } catch (err) {
        notification.attempts = (notification.attempts ?? 0) + 1;
        notification.lastError = (err as Error).message;
        if (notification.attempts >= 5) {
          notification.status = 'FAILED';
        }
        await this.notificationRepo.save(notification);
        failed += 1;
        this.metrics.increment('team_membership.notification_failure', { tenant: notification.tenantId });
      }
    }

    return { sent, failed };
  }

  // ---------------------------------------------------------------------------
  // Idempotency + transaction wrapper
  // ---------------------------------------------------------------------------

  private async executeIdempotent<T>(
    ctx: RequestContext,
    operation: string,
    payload: Record<string, unknown>,
    idempotencyKey: string | undefined,
    work: (manager: EntityManager) => Promise<T>,
    afterCommit?: (result: T) => void,
  ): Promise<IdempotentResult<T>> {
    if (!idempotencyKey) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'An idempotency key is required for membership mutations.',
      });
    }

    const requestHash = this.hashRequest(operation, payload);
    const teamId = String(payload.teamId ?? '');

    return this.lockService.withTeamLock(ctx.tenantId, teamId, async () => {
      const existing = await this.idempotencyRepo.findOne({
        where: { tenantId: ctx.tenantId, idempotencyKey },
      });

      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'The idempotency key was already used with a different request payload.',
          });
        }
        if (existing.status === 'COMPLETED' && existing.response) {
          return { data: existing.response as T, replayed: true };
        }
        throw new ConflictException({
          code: 'IDEMPOTENCY_IN_PROGRESS',
          message: 'A request with this idempotency key is currently being processed.',
        });
      }

      const record = this.idempotencyRepo.create({
        id: randomUUID(),
        tenantId: ctx.tenantId,
        idempotencyKey,
        operation,
        requestHash,
        status: 'IN_PROGRESS',
        createdAt: this.clock.now(),
      });
      await this.idempotencyRepo.save(record);

      try {
        const result = await this.dataSource.transaction(async (manager) => {
          const value = await work(manager);
          record.status = 'COMPLETED';
          record.response = value as unknown as Record<string, unknown>;
          record.completedAt = this.clock.now();
          await manager.save(TeamMembershipIdempotency, record);
          return value;
        });

        afterCommit?.(result);
        return { data: result, replayed: false };
      } catch (err) {
        record.status = 'FAILED';
        record.errorCode = (err as { response?: { code?: string } })?.response?.code ?? 'UNKNOWN';
        record.completedAt = this.clock.now();
        await this.idempotencyRepo.save(record).catch(() => undefined);
        throw err;
      }
    });
  }

  private hashRequest(operation: string, payload: Record<string, unknown>): string {
    const normalized = this.sortObject(payload);
    return createHash('sha256')
      .update(operation)
      .update(JSON.stringify(normalized))
      .digest('hex');
  }

  private sortObject(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((v) => this.sortObject(v));
    if (value && typeof value === 'object') {
      return Object.keys(value as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = this.sortObject((value as Record<string, unknown>)[key]);
          return acc;
        }, {});
    }
    return value;
  }

  // ---------------------------------------------------------------------------
  // Domain guards
  // ---------------------------------------------------------------------------

  private async requireMembership(
    manager: EntityManager,
    tenantId: string,
    teamId: string,
    userId: string,
  ): Promise<TeamMembership> {
    const membership = await manager.findOne(TeamMembership, {
      where: { tenantId, teamId, userId },
    });
    if (!membership) {
      throw new NotFoundException({
        code: 'MEMBERSHIP_NOT_FOUND',
        message: 'Membership not found.',
      });
    }
    return membership;
  }

  private assertVersion(membership: TeamMembership, expectedVersion?: number): void {
    if (expectedVersion !== undefined && membership.version !== expectedVersion) {
      throw new ConflictException({
        code: 'STALE_MEMBERSHIP_VERSION',
        message: `Expected version ${expectedVersion} but found ${membership.version}. Refresh and retry.`,
      });
    }
  }

  private assertActive(membership: TeamMembership): void {
    if (membership.status !== MembershipStatus.ACTIVE) {
      throw new ConflictException({
        code: 'MEMBERSHIP_NOT_ACTIVE',
        message: `Membership is in status ${membership.status} and cannot be modified.`,
      });
    }
  }

  private async assertNotLastOwner(
    manager: EntityManager,
    tenantId: string,
    teamId: string,
    userId: string,
  ): Promise<void> {
    const owners = await manager.find(TeamMembership, {
      where: {
        tenantId,
        teamId,
        role: MembershipRole.OWNER,
        status: In([MembershipStatus.ACTIVE, MembershipStatus.SCHEDULED]),
      },
    });
    const remaining = owners.filter((o) => o.userId !== userId);
    if (remaining.length === 0) {
      throw new ConflictException({
        code: 'LAST_OWNER_PROTECTED',
        message: 'Cannot remove or demote the last owner of the team. Assign another owner first.',
      });
    }
  }

  private async assertNoActiveFundingResponsibility(
    manager: EntityManager,
    membership: TeamMembership,
  ): Promise<void> {
    const responsibilities =