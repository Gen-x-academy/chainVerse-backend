import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { InjectQueue, Process, Processor } from '@nestjs/bull';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Job, Queue } from 'bull';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Repository,
  UpdateDateColumn,
} from 'typeorm';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { randomUUID } from 'crypto';

/* -------------------------------------------------------------------------- */
/*  Domain enums & constants                                                  */
/* -------------------------------------------------------------------------- */

export enum RematchReasonType {
  SKILL_GAP = 'skill_gap',
  DEPARTURE = 'departure',
}

export enum RematchStatus {
  REQUESTED = 'REQUESTED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  APPROVED = 'APPROVED',
  INVITED = 'INVITED',
  ACCEPTED = 'ACCEPTED',
  CONTINUITY_PLANNED = 'CONTINUITY_PLANNED',
  CONSENT_PENDING = 'CONSENT_PENDING',
  COMPLETED = 'COMPLETED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

export const REMATCH_ERROR_CODES = {
  INVALID_TRANSITION: 'REMATCH_INVALID_TRANSITION',
  STALE_VERSION: 'REMATCH_STALE_VERSION',
  NOT_FOUND: 'REMATCH_NOT_FOUND',
  FORBIDDEN: 'REMATCH_FORBIDDEN',
  INVALID_INPUT: 'REMATCH_INVALID_INPUT',
  DUPLICATE_REQUEST: 'REMATCH_DUPLICATE_REQUEST',
  INVITATION_EXPIRED: 'REMATCH_INVITATION_EXPIRED',
  CONSENT_REQUIRED: 'REMATCH_CONSENT_REQUIRED',
  CONTINUITY_REQUIRED: 'REMATCH_CONTINUITY_REQUIRED',
} as const;

export const REMATCH_QUEUE = 'team-rematching';
export const REMATCH_JOBS = {
  SWEEP: 'sweep',
  INVITATION_REMINDER: 'invitation-reminder',
  CONTINUITY_FOLLOW_UP: 'continuity-follow-up',
} as const;

export const REMATCH_ROLES = {
  REQUESTER: 'requester',
  COORDINATOR: 'coordinator',
  SUCCESSOR: 'successor',
  ADMIN: 'admin',
} as const;

export type RematchRole = (typeof REMATCH_ROLES)[keyof typeof REMATCH_ROLES];

const DEFAULT_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_CONSENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CONTINUITY_FOLLOW_UP_DELAY_MS = 3 * 24 * 60 * 60 * 1000;

/* -------------------------------------------------------------------------- */
/*  State machine                                                             */
/* -------------------------------------------------------------------------- */

const ALLOWED_TRANSITIONS: Record<RematchStatus, RematchStatus[]> = {
  [RematchStatus.REQUESTED]: [
    RematchStatus.UNDER_REVIEW,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.UNDER_REVIEW]: [
    RematchStatus.APPROVED,
    RematchStatus.REJECTED,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.APPROVED]: [
    RematchStatus.INVITED,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.INVITED]: [
    RematchStatus.ACCEPTED,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.ACCEPTED]: [
    RematchStatus.CONTINUITY_PLANNED,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.CONTINUITY_PLANNED]: [
    RematchStatus.CONSENT_PENDING,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.CONSENT_PENDING]: [
    RematchStatus.COMPLETED,
    RematchStatus.CANCELLED,
    RematchStatus.EXPIRED,
  ],
  [RematchStatus.COMPLETED]: [],
  [RematchStatus.REJECTED]: [],
  [RematchStatus.CANCELLED]: [],
  [RematchStatus.EXPIRED]: [],
};

export interface TransitionResult {
  ok: boolean;
  code?: string;
  from?: RematchStatus;
  to?: RematchStatus;
}

/**
 * Guarded state-machine transition helper.
 * Rejects invalid or stale transitions with stable, actionable error codes.
 */
export function assertTransition(
  from: RematchStatus,
  to: RematchStatus,
  currentVersion: number,
  expectedVersion: number,
): TransitionResult {
  if (currentVersion !== expectedVersion) {
    return { ok: false, code: REMATCH_ERROR_CODES.STALE_VERSION, from, to };
  }
  const allowed = ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return { ok: false, code: REMATCH_ERROR_CODES.INVALID_TRANSITION, from, to };
  }
  return { ok: true, from, to };
}

/* -------------------------------------------------------------------------- */
/*  Entities                                                                  */
/* -------------------------------------------------------------------------- */

export interface InvitationSubDocument {
  successorId: string;
  invitedBy: string;
  invitedAt: string;
  expiresAt: string;
  acceptedAt?: string;
  declinedAt?: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
}

export interface ContinuityPlanSubDocument {
  planSummary: string;
  handoverOwnerId: string;
  milestones: Array<{ label: string; dueAt: string; done: boolean }>;
  plannedAt: string;
  followUpAt?: string;
}

export interface ConsentSubDocument {
  subjectId: string;
  granted: boolean;
  grantedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
}

@Entity('team_rematch_requests')
@Index(['tenantId', 'organizationId', 'status'])
@Index(['tenantId', 'idempotencyKey'], { unique: true })
export class TeamRematchRequestEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  tenantId: string;

  @Column('uuid')
  organizationId: string;

  @Column('uuid')
  requesterId: string;

  @Column({ type: 'enum', enum: RematchReasonType })
  reasonType: RematchReasonType;

  @Column({ type: 'enum', enum: RematchStatus, default: RematchStatus.REQUESTED })
  status: RematchStatus;

  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'varchar', length: 128 })
  idempotencyKey: string;

  @Column({ type: 'uuid', nullable: true })
  teamId?: string | null;

  @Column({ type: 'uuid', nullable: true })
  departingMemberId?: string | null;

  @Column({ type: 'jsonb', nullable: true })
  invitation?: InvitationSubDocument | null;

  @Column({ type: 'jsonb', nullable: true })
  continuityPlan?: ContinuityPlanSubDocument | null;

  @Column({ type: 'jsonb', nullable: true })
  consent?: ConsentSubDocument | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  decisionCode?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt?: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}

@Entity('team_rematch_audit')
@Index(['tenantId', 'requestId'])
export class TeamRematchAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  tenantId: string;

  @Column('uuid')
  requestId: string;

  @Column('uuid')
  actorId: string;

  @Column({ type: 'varchar', length: 64 })
  action: string;

  @Column({ type: 'varchar', length: 64 })
  transition: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}

/* -------------------------------------------------------------------------- */
/*  DTOs                                                                      */
/* -------------------------------------------------------------------------- */

export class CreateRematchRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  organizationId: string;

  @ApiProperty({ enum: RematchReasonType })
  @IsEnum(RematchReasonType)
  reasonType: RematchReasonType;

  @ApiProperty({ required: false, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiProperty({ required: false, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  departingMemberId?: string;

  @ApiProperty({ required: false, maxLength: 128 })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}

export class TransitionRematchDto {
  @ApiProperty({ enum: RematchStatus })
  @IsEnum(RematchStatus)
  status: RematchStatus;

  @ApiProperty({ minimum: 1 })
  version: number;

  @ApiProperty({ required: false, maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  decisionCode?: string;
}

export class InviteSuccessorDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  successorId: string;

  @ApiProperty({ minimum: 1 })
  version: number;
}

export class PlanContinuityDto {
  @ApiProperty({ maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  planSummary: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  handoverOwnerId: string;

  @ApiProperty({ minimum: 1 })
  version: number;
}

export class RecordConsentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  subjectId: string;

  @ApiProperty()
  granted: boolean;

  @ApiProperty({ minimum: 1 })
  version: number;
}

/* -------------------------------------------------------------------------- */
/*  Guards                                                                    */
/* -------------------------------------------------------------------------- */

export interface RematchActor {
  userId: string;
  tenantId: string;
  roles: string[];
}

export function extractActor(req: any): RematchActor {
  const user = req?.user ?? {};
  const tenantId = req?.tenantId ?? user.tenantId ?? req?.headers?.['x-tenant-id'];
  const roles: string[] = Array.isArray(user.roles)
    ? user.roles
    : typeof user.role === 'string'
      ? [user.role]
      : [];
  return {
    userId: user.id ?? user.userId ?? user.sub ?? '',
    tenantId: typeof tenantId === 'string' ? tenantId : '',
    roles,
  };
}

@Injectable()
export class RematchAuthGuard {
  private readonly logger = new Logger(RematchAuthGuard.name);

  canActivate(context: any): boolean {
    const req = context.switchToHttp().getRequest();
    const actor = extractActor(req);
    if (!actor.userId || !actor.tenantId) {
      this.logger.warn('Denied rematch access: missing identity or tenant');
      throw new ForbiddenException({
        code: REMATCH_ERROR_CODES.FORBIDDEN,
        message: 'Authentication and tenant context are required',
      });
    }
    req.rematchActor = actor;
    return true;
  }
}

export function requireRoles(actor: RematchActor, allowed: RematchRole[]): void {
  const hasRole = actor.roles.some((r) => allowed.includes(r as RematchRole));
  if (!hasRole) {
    throw new ForbiddenException({
      code: REMATCH_ERROR_CODES.FORBIDDEN,
      message: 'Insufficient role for this rematch operation',
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Audit service                                                             */
/* -------------------------------------------------------------------------- */

@Injectable()
export class RematchAuditService {
  private readonly logger = new Logger(RematchAuditService.name);

  constructor(
    @InjectRepository(TeamRematchAuditEntity)
    private readonly auditRepo: Repository<TeamRematchAuditEntity>,
  ) {}

  /**
   * Writes only ids, actor, action and transition. No rationale or personal data.
   */
  async record(params: {
    tenantId: string;
    requestId: string;
    actorId: string;
    action: string;
    transition: string;
  }): Promise<void> {
    try {
      await this.auditRepo.insert({
        tenantId: params.tenantId,
        requestId: params.requestId,
        actorId: params.actorId,
        action: params.action,
        transition: params.transition,
      });
    } catch (err) {
      this.logger.error(`Failed to write rematch audit record: ${(err as Error).message}`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Repository / service layer                                                */
/* -------------------------------------------------------------------------- */

@Injectable()
export class TeamRematchingService {
  private readonly logger = new Logger(TeamRematchingService.name);

  constructor(
    @InjectRepository(TeamRematchRequestEntity)
    private readonly repo: Repository<TeamRematchRequestEntity>,
    private readonly audit: RematchAuditService,
    @InjectQueue(REMATCH_QUEUE)
    private readonly queue: Queue,
  ) {}

  async create(
    actor: RematchActor,
    dto: CreateRematchRequestDto,
  ): Promise<TeamRematchRequestEntity> {
    const idempotencyKey = dto.idempotencyKey ?? randomUUID();

    const existing = await this.repo.findOne({
      where: { tenantId: actor.tenantId, idempotencyKey },
    });
    if (existing) {
      return existing;
    }

    const entity = this.repo.create({
      tenantId: actor.tenantId,
      organizationId: dto.organizationId,
      requesterId: actor.userId,
      reasonType: dto.reasonType,
      status: RematchStatus.REQUESTED,
      version: 1,
      idempotencyKey,
      teamId: dto.teamId ?? null,
      departingMemberId: dto.departingMemberId ?? null,
      expiresAt: new Date(Date.now() + DEFAULT_INVITATION_TTL_MS),
    });

    try {
      const saved = await this.repo.save(entity);
      await this.audit.record({
        tenantId: actor.tenantId,
        requestId: saved.id,
        actorId: actor.userId,
        action: 'CREATE',
        transition: `NONE->${RematchStatus.REQUESTED}`,
      });
      return saved;
    } catch (err) {
      // Unique constraint on (tenantId, idempotencyKey) — return existing record.
      const raced = await this.repo.findOne({
        where: { tenantId: actor.tenantId, idempotencyKey },
      });
      if (raced) {
        return raced;
      }
      throw err;
    }
  }

  async findOne(tenantId: string, id: string): Promise<TeamRematchRequestEntity> {
    const entity = await this.repo.findOne({ where: { tenantId, id } });
    if (!entity) {
      throw new NotFoundException({
        code: REMATCH_ERROR_CODES.NOT_FOUND,
        message: 'Rematch request not found',
      });
    }
    return entity;
  }

  async list(tenantId: string, status?: RematchStatus): Promise<TeamRematchRequestEntity[]> {
    const where: any = { tenantId };
    if (status) {
      where.status = status;
    }
    return this.repo.find({ where, order: { createdAt: 'DESC' }, take: 100 });
  }

  /**
   * Conditional/optimistic update so transitions are applied exactly once.
   */
  private async conditionalTransition(
    tenantId: string,
    id: string,
    expectedVersion: number,
    to: RematchStatus,
    patch: Partial<TeamRematchRequestEntity>,
    actorId: string,
    action: string,
  ): Promise<TeamRematchRequestEntity> {
    const current = await this.findOne(tenantId, id);
    const check = assertTransition(current.status, to, current.version, expectedVersion);
    if (!check.ok) {
      if (check.code === REMATCH_ERROR_CODES.STALE_VERSION) {
        throw new ConflictException({
          code: REMATCH_ERROR_CODES.STALE_VERSION,
          message: 'Rematch request was modified by another operation',
        });
      }
      throw new BadRequestException({
        code: REMATCH_ERROR_CODES.INVALID_TRANSITION,
        message: `Cannot transition from ${current.status} to ${to}`,
      });
    }

    const result = await this.repo
      .createQueryBuilder()
      .update(TeamRematchRequestEntity)
      .set({
        ...patch,
        status: to,
        version: () => 'version + 1',
      })
      .where('id = :id', { id })
      .andWhere('tenantId = :tenantId', { tenantId })
      .andWhere('version = :expectedVersion', { expectedVersion })
      .andWhere('status = :fromStatus', { fromStatus: current.status })
      .execute();

    if (!result.affected || result.affected === 0) {
      throw new ConflictException({
        code: REMATCH_ERROR_CODES.STALE_VERSION,
        message: 'Rematch request was modified by another operation',
      });
    }

    await this.audit.record({
      tenantId,
      requestId: id,
      actorId,
      action,
      transition: `${current.status}->${to}`,
    });

    return this.findOne(tenantId, id);
  }

  async transition(
    actor: RematchActor,
    id: string,
    dto: TransitionRematchDto,
  ): Promise<TeamRematchRequestEntity> {
    const patch: Partial<TeamRematchRequestEntity> = {};
    if (dto.decisionCode) {
      patch.decisionCode = dto.decisionCode;
    }
    return this.conditionalTransition(
      actor.tenantId,
      id,
      dto.version,
      dto.status,
      patch,
      actor.userId,
      'TRANSITION',
    );
  }

  async inviteSuccessor(
    actor: RematchActor,
    id: string,
    dto: InviteSuccessorDto,
  ): Promise<TeamRematchRequestEntity> {
    const current = await this.findOne(actor.tenantId, id);
    if (current.status !== RematchStatus.APPROVED) {
      throw new BadRequestException({
        code: REMATCH_ERROR_CODES.INVALID_TRANSITION,
        message: 'Successor can only be invited after approval',
      });
    }
    const now = Date.now();
    const invitation: InvitationSubDocument = {
      successorId: dto.successorId,
      invitedBy: actor.userId,
      invitedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + DEFAULT_INVITATION_TTL_MS).toISOString(),
      status: 'PENDING',
    };
    const updated = await this.conditionalTransition(
      actor.tenantId,
      id,
      dto.version,
      RematchStatus.INVITED,
      { invitation },
      actor.userId,
      'INVITE_SUCCESSOR',
    );
    await this.queue.add(
      REMATCH_JOBS.INVITATION_REMINDER,
      { tenantId: actor.tenantId, requestId: id },
      { delay: DEFAULT_INVITATION_TTL_MS / 2, jobId: `rematch-invite-${id}` },
    );
    return updated;
  }

  async planContinuity(
    actor: RematchActor,
    id: string,
    dto: PlanContinuityDto,
  ): Promise<TeamRematchRequestEntity> {
    const current = await this.findOne(actor.tenantId, id);
    if (current.status !== RematchStatus.ACCEPTED) {
      throw new BadRequestException({
        code: REMATCH_ERROR_CODES.CONTINUITY_REQUIRED,
        message: 'Continuity plan requires an accepted successor',
      });
    }
    const now = Date.now();
    const continuityPlan: ContinuityPlanSubDocument = {
      planSummary: dto.planSummary,
      handoverOwnerId: dto.handoverOwnerId,
      milestones: [],
      plannedAt: new Date(now).toISOString(),
      followUpAt: new Date(now + CONTINUITY_FOLLOW_UP_DELAY_MS).toISOString(),
    };
    const updated = await this.conditionalTransition(
      actor.tenantId,
      id,
      dto.version,
      RematchStatus.CONTINUITY_PLANNED,
      { continuityPlan },
      actor.userId,
      'PLAN_CONTINUITY',
    );
    await this.queue.add(
      REMATCH_JOBS.CONTINUITY_FOLLOW_UP,
      { tenantId: actor.tenantId, requestId: id },
      { delay: CONTINUITY_FOLLOW_UP_DELAY_MS, jobId: `rematch-continuity-${id}` },
    );
    return updated;
  }

  async recordConsent(
    actor: RematchActor,
    id: string,
    dto: RecordConsentDto,
  ): Promise<TeamRematchRequestEntity> {
    const current = await this.findOne(actor.tenantId, id);
    if (current.status !== RematchStatus.CONTINUITY_PLANNED) {
      throw new BadRequestException({
        code: REMATCH_ERROR_CODES.CONSENT_REQUIRED,
        message: 'Consent can only be recorded after continuity planning',
      });
    }
    const now = Date.now();
    const consent: ConsentSubDocument = {
      subjectId: dto.subjectId,
      granted: dto.granted,
      grantedAt: dto.granted ? new Date(now).toISOString() : undefined,
      expiresAt: dto.granted ? new Date(now + DEFAULT_CONSENT_TTL_MS).toISOString() : undefined,
    };
    return this.conditionalTransition(
      actor.tenantId,
      id,
      dto.version,
      RematchStatus.CONSENT_PENDING,
      { consent },
      actor.userId,
      'RECORD_CONSENT',
    );
  }

  async complete(
    actor: RematchActor,
    id: string,
    version: number,
  ): Promise<TeamRematchRequestEntity> {
    const current = await this.findOne(actor.tenantId, id);
    if (current.status !== RematchStatus.CONSENT_PENDING || !current.consent?.granted) {
      throw new BadRequestException({
        code: REMATCH_ERROR_CODES.CONSENT_REQUIRED,
        message: 'Consent must be granted before completion',
      });
    }
    return this.conditionalTransition(
      actor.tenantId,
      id,
      version,
      RematchStatus.COMPLETED,
      {},
      actor.userId,
      'COMPLETE',
    );
  }

  /**
   * Sweeper: expire stale invitations/requests and enqueue reminders.
   */
  async sweep(): Promise<{ expired: number; reminded: number }> {
    const now = new Date();
    const stale = await this.repo
      .createQueryBuilder('r')
      .where('r.expiresAt IS NOT NULL AND r.expiresAt < :now', { now })
      .andWhere('r.status NOT IN (:...terminal)', {
        terminal: [
          RematchStatus.COMPLETED,
          RematchStatus.REJECTED,
          RematchStatus.CANCELLED,
          RematchStatus.EXPIRED,
        ],
      })
      .take(200)
      .getMany();

    let expired = 0;
    for (const req of stale) {
      try {
        await this.conditionalTransition(
          req.tenantId,
          req.id,
          req.version,
          RematchStatus.EXPIRED,
          {},
          'system',
          'SWEEP_EXPIRE',
        );
        expired += 1;
      } catch (err) {
        this.logger.warn(`Sweep skipped ${req.id}: ${(err as Error).message}`);
      }
    }

    const invited = await this.repo.find({
      where: { status: RematchStatus.INVITED },
      take: 200,
    });
    let reminded = 0;
    for (const req of invited) {
      if (req.invitation?.status === 'PENDING') {
        await this.queue.add(
          REMATCH_JOBS.INVITATION_REMINDER,
          { tenantId: req.tenantId, requestId: req.id },
          { jobId: `rematch-remind-${req.id}-${Date.now()}` },
        );
        reminded += 1;
      }
    }
    return { expired, reminded };
  }
}

/* -------------------------------------------------------------------------- */
/*  Background processing                                                     */
/* -------------------------------------------------------------------------- */

@Processor(REMATCH_QUEUE)
export class TeamRematchingProcessor {
  private readonly logger = new Logger(TeamRematchingProcessor.name);

  constructor(private readonly service: TeamRematchingService) {}

  @Process(REMATCH_JOBS.SWEEP)
  async handleSweep(): Promise<void> {
    const result = await this.service.sweep();
    this.logger.log(`Rematch sweep complete: expired=${result.expired} reminded=${result.reminded}`);
  }

  @Process(REMATCH_JOBS.INVITATION_REMINDER)
  async handleInvitationReminder(job: Job<{ tenantId: string; requestId: string }>): Promise<void> {
    this.logger.log(
      `Invitation reminder for request ${job.data.requestId} (tenant ${job.data.tenantId})`,
    );
  }

  @Process(REMATCH_JOBS.CONTINUITY_FOLLOW_UP)
  async handleContinuityFollowUp(job: Job<{ tenantId: string; requestId: string }>): Promise<void> {
    this.logger.log(
      `Continuity follow-up for request ${job.data.requestId} (tenant ${job.data.tenantId})`,
    );
  }
}

@Injectable()
export class TeamRematchingScheduler {
  private readonly logger = new Logger(TeamRematchingScheduler.name);

  constructor(
    private readonly service: TeamRematchingService,
    @InjectQueue(REMATCH_QUEUE)
    private readonly queue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async scheduleSweep(): Promise<void> {
    await this.queue.add(
      REMATCH_JOBS.SWEEP,
      {},
      { jobId: `rematch-sweep-${new Date().toISOString().slice(0, 13)}`, removeOnComplete: true },
    );
    this.logger.debug('Scheduled rematch sweep job');
  }
}

/* -------------------------------------------------------------------------- */
/*  Controller (deny-by-default)                                              */
/* -------------------------------------------------------------------------- */

@ApiTags('team-rematching')
@ApiBearerAuth()
@Controller('team-rematching')
@UseGuards(RematchAuthGuard)
export class TeamRematchingController {
  constructor(private readonly service: TeamRematchingService) {}

  @Post()
  @ApiOperation({ summary: 'Create a team rematch request' })
  async create(@Req() req: any, @Body() dto: CreateRematchRequestDto) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.REQUESTER, REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN]);
    return this.service.create(actor, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List rematch requests for the current tenant' })
  async list(@Req() req: any, @Query('status') status?: RematchStatus) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN, REMATCH_ROLES.REQUESTER]);
    return this.service.list(actor.tenantId, status);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a rematch request' })
  async getOne(@Req() req: any, @Param('id', new ParseUUIDPipe()) id: string) {
    const actor = extractActor(req);
    requireRoles(actor, [
      REMATCH_ROLES.COORDINATOR,
      REMATCH_ROLES.ADMIN,
      REMATCH_ROLES.REQUESTER,
      REMATCH_ROLES.SUCCESSOR,
    ]);
    return this.service.findOne(actor.tenantId, id);
  }

  @Post(':id/transition')
  @ApiOperation({ summary: 'Transition a rematch request status' })
  async transition(
    @Req() req: any,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: TransitionRematchDto,
  ) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN]);
    return this.service.transition(actor, id, dto);
  }

  @Post(':id/invite')
  @ApiOperation({ summary: 'Invite a successor to the rematch' })
  async invite(
    @Req() req: any,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: InviteSuccessorDto,
  ) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN]);
    return this.service.inviteSuccessor(actor, id, dto);
  }

  @Post(':id/continuity')
  @ApiOperation({ summary: 'Plan continuity for the rematch' })
  async continuity(
    @Req() req: any,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PlanContinuityDto,
  ) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN]);
    return this.service.planContinuity(actor, id, dto);
  }

  @Post(':id/consent')
  @ApiOperation({ summary: 'Record consent for the rematch' })
  async consent(
    @Req() req: any,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RecordConsentDto,
  ) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.SUCCESSOR, REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN]);
    return this.service.recordConsent(actor, id, dto);
  }

  @Post(':id/complete')
  @ApiOperation({ summary: 'Complete the rematch workflow' })
  async complete(
    @Req() req: any,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { version: number },
  ) {
    const actor = extractActor(req);
    requireRoles(actor, [REMATCH_ROLES.COORDINATOR, REMATCH_ROLES.ADMIN]);
    return this.service.complete(actor, id, body.version);
  }
}

/* -------------------------------------------------------------------------- */
/*  Module                                                                    */
/* -------------------------------------------------------------------------- */

@Module({
  imports: [
    TypeOrmModule.forFeature([TeamRematchRequestEntity, TeamRematchAuditEntity]),
    // BullModule.registerQueue({ name: REMATCH_QUEUE }) is expected to be
    // registered globally in AppModule via BullModule.forRoot.
  ],
  controllers: [TeamRematchingController],
  providers: [
    TeamRematchingService,
    RematchAuditService,
    TeamRematchingProcessor,
    TeamRematchingScheduler,
    RematchAuthGuard,
  ],
  exports: [TeamRematchingService, RematchAuditService],
})
export class TeamRematchingModule {}