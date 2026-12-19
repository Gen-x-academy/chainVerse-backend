import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';

import { ProjectCharter, CharterStatus, CharterSectionKey } from './entities/project-charter.entity';
import { CharterSection } from './entities/charter-section.entity';
import { CharterAuditEvent } from './entities/charter-audit-event.entity';
import { CreateProjectCharterDto } from './dto/create-project-charter.dto';
import { UpdateCharterSectionDto } from './dto/update-charter-section.dto';
import { TransitionCharterDto } from './dto/transition-charter.dto';
import { ListProjectChartersDto } from './dto/list-project-charters.dto';
import { TermsConditionsManagementService } from '../terms-conditions/terms-conditions.service';
import { CapstoneConductService } from '../capstone-conduct/capstone-conduct.service';
import { ProjectCharterEventsService } from './project-charters.events';
import { ProjectCharterMetricsService } from './project-charters.metrics';
import { ProjectCharterTracingService } from './project-charters.tracing';
import { RequestActor } from '../common/interfaces/request-actor.interface';

export const CHARTER_ERROR_CODES = {
  INVALID_TRANSITION: 'CHARTER_INVALID_TRANSITION',
  STALE_TRANSITION: 'CHARTER_STALE_TRANSITION',
  MISSING_SECTION: 'CHARTER_MISSING_SECTION',
  INVALID_SECTION: 'CHARTER_INVALID_SECTION',
  TERMS_VERSION_REQUIRED: 'CHARTER_TERMS_VERSION_REQUIRED',
  TERMS_VERSION_UNKNOWN: 'CHARTER_TERMS_VERSION_UNKNOWN',
  TERMS_VERSION_NOT_ACCEPTED: 'CHARTER_TERMS_VERSION_NOT_ACCEPTED',
  CONDUCT_NOT_ACCEPTED: 'CHARTER_CONDUCT_NOT_ACCEPTED',
  CONDUCT_POLICY_VIOLATION: 'CHARTER_CONDUCT_POLICY_VIOLATION',
  VERSION_CONFLICT: 'CHARTER_VERSION_CONFLICT',
  IDEMPOTENCY_CONFLICT: 'CHARTER_IDEMPOTENCY_CONFLICT',
  FORBIDDEN: 'CHARTER_FORBIDDEN',
  NOT_FOUND: 'CHARTER_NOT_FOUND',
  TENANT_MISMATCH: 'CHARTER_TENANT_MISMATCH',
  DUPLICATE_CHARTER: 'CHARTER_DUPLICATE',
  LOCKED: 'CHARTER_LOCKED',
} as const;

export type CharterErrorCode = (typeof CHARTER_ERROR_CODES)[keyof typeof CHARTER_ERROR_CODES];

export const REQUIRED_CHARTER_SECTIONS: CharterSectionKey[] = [
  CharterSectionKey.SCOPE,
  CharterSectionKey.OUTCOMES,
  CharterSectionKey.ROLES,
  CharterSectionKey.GOVERNANCE,
  CharterSectionKey.COMMUNICATION,
  CharterSectionKey.TIMELINE,
  CharterSectionKey.FUNDING,
  CharterSectionKey.INTELLECTUAL_PROPERTY,
  CharterSectionKey.DATA,
  CharterSectionKey.PUBLICATION,
  CharterSectionKey.CONDUCT,
  CharterSectionKey.ACCEPTED_TERMS,
];

const ALLOWED_TRANSITIONS: Record<CharterStatus, CharterStatus[]> = {
  [CharterStatus.DRAFT]: [CharterStatus.SUBMITTED, CharterStatus.ARCHIVED],
  [CharterStatus.SUBMITTED]: [CharterStatus.UNDER_REVIEW, CharterStatus.DRAFT, CharterStatus.ARCHIVED],
  [CharterStatus.UNDER_REVIEW]: [CharterStatus.APPROVED, CharterStatus.CHANGES_REQUESTED, CharterStatus.ARCHIVED],
  [CharterStatus.CHANGES_REQUESTED]: [CharterStatus.SUBMITTED, CharterStatus.DRAFT, CharterStatus.ARCHIVED],
  [CharterStatus.APPROVED]: [CharterStatus.ACTIVE, CharterStatus.ARCHIVED],
  [CharterStatus.ACTIVE]: [CharterStatus.AMENDED, CharterStatus.COMPLETED, CharterStatus.ARCHIVED],
  [CharterStatus.AMENDED]: [CharterStatus.UNDER_REVIEW, CharterStatus.ACTIVE, CharterStatus.ARCHIVED],
  [CharterStatus.COMPLETED]: [CharterStatus.ARCHIVED],
  [CharterStatus.ARCHIVED]: [],
};

const EDITABLE_STATUSES: CharterStatus[] = [
  CharterStatus.DRAFT,
  CharterStatus.CHANGES_REQUESTED,
  CharterStatus.AMENDED,
];

const MAX_SECTION_CONTENT_LENGTH = 50_000;
const MAX_TITLE_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 2_000;

@Injectable()
export class ProjectChartersService {
  private readonly logger = new Logger(ProjectChartersService.name);

  constructor(
    @InjectRepository(ProjectCharter)
    private readonly charterRepository: Repository<ProjectCharter>,
    @InjectRepository(CharterSection)
    private readonly sectionRepository: Repository<CharterSection>,
    @InjectRepository(CharterAuditEvent)
    private readonly auditRepository: Repository<CharterAuditEvent>,
    private readonly termsConditionsService: TermsConditionsManagementService,
    private readonly capstoneConductService: CapstoneConductService,
    private readonly eventsService: ProjectCharterEventsService,
    private readonly metricsService: ProjectCharterMetricsService,
    private readonly tracingService: ProjectCharterTracingService,
  ) {}

  async create(
    dto: CreateProjectCharterDto,
    actor: RequestActor,
    idempotencyKey?: string,
  ): Promise<ProjectCharter> {
    this.assertAuthenticated(actor);
    this.assertTenantScope(actor, dto.tenantId);
    this.assertCanCreate(actor);

    return this.tracingService.trace('project_charter.create', async (span) => {
      span.setAttribute('tenant.id', dto.tenantId);
      span.setAttribute('actor.id', actor.userId);

      this.validateCreateInput(dto);

      if (idempotencyKey) {
        const existing = await this.charterRepository.findOne({
          where: {
            tenantId: dto.tenantId,
            idempotencyKey,
          },
        });
        if (existing) {
          if (existing.createdBy !== actor.userId) {
            throw new ConflictException({
              code: CHARTER_ERROR_CODES.IDEMPOTENCY_CONFLICT,
              message: 'Idempotency key already used by another actor.',
            });
          }
          this.metricsService.recordIdempotentReplay('create');
          return this.redact(existing);
        }
      }

      const duplicate = await this.charterRepository.findOne({
        where: {
          tenantId: dto.tenantId,
          projectId: dto.projectId,
          status: CharterStatus.DRAFT,
        },
      });
      if (duplicate) {
        throw new ConflictException({
          code: CHARTER_ERROR_CODES.DUPLICATE_CHARTER,
          message: 'A draft charter already exists for this project.',
        });
      }

      const termsVersion = await this.resolveAcceptedTermsVersion(dto, actor);
      await this.assertConductCompliance(actor, dto.tenantId, dto.conductAcceptanceId);

      const charter = this.charterRepository.create({
        id: randomUUID(),
        tenantId: dto.tenantId,
        projectId: dto.projectId,
        title: dto.title.trim(),
        summary: dto.summary?.trim() ?? null,
        status: CharterStatus.DRAFT,
        version: 1,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        acceptedTermsVersion: termsVersion.version,
        acceptedTermsId: termsVersion.id,
        conductAcceptanceId: dto.conductAcceptanceId ?? null,
        idempotencyKey: idempotencyKey ?? null,
        metadata: this.sanitizeMetadata(dto.metadata),
      });

      const saved = await this.charterRepository.manager.transaction(async (manager) => {
        const persisted = await manager.save(ProjectCharter, charter);

        const sections = REQUIRED_CHARTER_SECTIONS.map((key) =>
          manager.create(CharterSection, {
            id: randomUUID(),
            charterId: persisted.id,
            tenantId: persisted.tenantId,
            sectionKey: key,
            content: this.defaultSectionContent(key, dto),
            completed: false,
            updatedBy: actor.userId,
          }),
        );
        await manager.save(CharterSection, sections);

        await manager.save(CharterAuditEvent, {
          id: randomUUID(),
          charterId: persisted.id,
          tenantId: persisted.tenantId,
          actorId: actor.userId,
          action: 'charter.created',
          fromStatus: null,
          toStatus: CharterStatus.DRAFT,
          version: persisted.version,
          metadata: { projectId: dto.projectId },
        });

        return persisted;
      });

      this.metricsService.recordCharterCreated(dto.tenantId);
      await this.eventsService.emitCharterCreated({
        charterId: saved.id,
        tenantId: saved.tenantId,
        projectId: saved.projectId,
        actorId: actor.userId,
        version: saved.version,
      });

      this.logger.log(
        `Project charter created charterId=${saved.id} tenantId=${saved.tenantId} actorId=${actor.userId}`,
      );

      return this.redact(saved);
    });
  }

  async findById(id: string, actor: RequestActor): Promise<ProjectCharter> {
    this.assertAuthenticated(actor);

    return this.tracingService.trace('project_charter.findById', async (span) => {
      span.setAttribute('charter.id', id);

      const charter = await this.charterRepository.findOne({
        where: { id },
        relations: ['sections'],
      });

      if (!charter) {
        throw new NotFoundException({
          code: CHARTER_ERROR_CODES.NOT_FOUND,
          message: 'Project charter not found.',
        });
      }

      this.assertTenantScope(actor, charter.tenantId);
      this.assertCanRead(actor, charter);

      return this.redact(charter);
    });
  }

  async list(
    query: ListProjectChartersDto,
    actor: RequestActor,
  ): Promise<{ items: ProjectCharter[]; total: number }> {
    this.assertAuthenticated(actor);
    this.assertTenantScope(actor, query.tenantId);
    this.assertCanList(actor);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));

    const qb = this.charterRepository
      .createQueryBuilder('charter')
      .where('charter.tenantId = :tenantId', { tenantId: query.tenantId });

    if (query.projectId) {
      qb.andWhere('charter.projectId = :projectId', { projectId: query.projectId });
    }
    if (query.status) {
      qb.andWhere('charter.status = :status', { status: query.status });
    }
    if (query.search) {
      qb.andWhere('(charter.title ILIKE :search OR charter.summary ILIKE :search)', {
        search: `%${query.search.replace(/[%_]/g, '\\$&')}%`,
      });
    }

    qb.orderBy('charter.updatedAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items: items.map((item) => this.redact(item)),
      total,
    };
  }

  async updateSection(
    charterId: string,
    sectionKey: CharterSectionKey,
    dto: UpdateCharterSectionDto,
    actor: RequestActor,
  ): Promise<ProjectCharter> {
    this.assertAuthenticated(actor);

    return this.tracingService.trace('project_charter.updateSection', async (span) => {
      span.setAttribute('charter.id', charterId);
      span.setAttribute('section.key', sectionKey);

      if (!REQUIRED_CHARTER_SECTIONS.includes(sectionKey)) {
        throw new BadRequestException({
          code: CHARTER_ERROR_CODES.INVALID_SECTION,
          message: `Unknown charter section: ${sectionKey}.`,
        });
      }

      this.validateSectionContent(dto.content);

      const charter = await this.charterRepository.findOne({
        where: { id: charterId },
        relations: ['sections'],
      });

      if (!charter) {
        throw new NotFoundException({
          code: CHARTER_ERROR_CODES.NOT_FOUND,
          message: 'Project charter not found.',
        });
      }

      this.assertTenantScope(actor, charter.tenantId);
      this.assertCanEdit(actor, charter);

      if (!EDITABLE_STATUSES.includes(charter.status)) {
        throw new ConflictException({
          code: CHARTER_ERROR_CODES.LOCKED,
          message: `Charter cannot be edited while in status ${charter.status}.`,
        });
      }

      if (dto.expectedVersion !== undefined && dto.expectedVersion !== charter.version) {
        throw new ConflictException({
          code: CHARTER_ERROR_CODES.VERSION_CONFLICT,
          message: 'Charter has been modified by another request.',
          details: { expectedVersion: dto.expectedVersion, currentVersion: charter.version },
        });
      }

      const section = charter.sections?.find((s) => s.sectionKey === sectionKey);
      if (!section) {
        throw new NotFoundException({
          code: CHARTER_ERROR_CODES.MISSING_SECTION,
          message: `Section ${sectionKey} does not exist on this charter.`,
        });
      }

      const updated = await this.charterRepository.manager.transaction(async (manager) => {
        section.content = dto.content;
        section.completed = dto.completed ?? this.isSectionComplete(dto.content);
        section.updatedBy = actor.userId;
        await manager.save(CharterSection, section);

        const result = await manager
          .createQueryBuilder()
          .update(ProjectCharter)
          .set({
            version: () => '"version" + 1',
            updatedBy: actor.userId,
            updatedAt: new Date(),
          })
          .where('id = :id', { id: charterId })
          .andWhere('version = :version', { version: charter.version })
          .execute();

        if (result.affected === 0) {
          throw new ConflictException({
            code: CHARTER_ERROR_CODES.VERSION_CONFLICT,
            message: 'Charter has been modified by another request.',
          });
        }

        await manager.save(CharterAuditEvent, {
          id: randomUUID(),
          charterId,
          tenantId: charter.tenantId,
          actorId: actor.userId,
          action: 'charter.section_updated',
          fromStatus: charter.status,
          toStatus: charter.status,
          version: charter.version + 1,
          metadata: { sectionKey },
        });

        return manager.findOne(ProjectCharter, {
          where: { id: charterId },
          relations: ['sections'],
        });
      });

      if (!updated) {
        throw new NotFoundException({
          code: CHARTER_ERROR_CODES.NOT_FOUND,
          message: 'Project charter not found.',
        });
      }

      this.metricsService.recordSectionUpdated(charter.tenantId, sectionKey);
      await this.eventsService.emitCharterUpdated({
        charterId,
        tenantId: charter.tenantId,
        actorId: actor.userId,
        version: updated.version,
        sectionKey,
      });

      return this.redact(updated);
    });
  }

  async transition(
    charterId: string,
    dto: TransitionCharterDto,
    actor: RequestActor,
  ): Promise<ProjectCharter> {
    this.assertAuthenticated(actor);

    return this.tracingService.trace('project_charter.transition', async (span) => {
      span.setAttribute('charter.id', charterId);
      span.setAttribute('transition.to', dto.toStatus);

      const charter = await this.charterRepository.findOne({
        where: { id: charterId },
        relations: ['sections'],
      });

      if (!charter) {
        throw new NotFoundException({
          code: CHARTER_ERROR_CODES.NOT_FOUND,
          message: 'Project charter not found.',
        });
      }

      this.assertTenantScope(actor, charter.tenantId);
      this.assertCanTransition(actor, charter, dto.toStatus);

      if (dto.expectedVersion !== undefined && dto.expectedVersion !== charter.version) {
        throw new ConflictException({
          code: CHARTER_ERROR_CODES.STALE_TRANSITION,
          message: 'Charter state is stale; refresh and retry.',
          details: { expectedVersion: dto.expectedVersion, currentVersion: charter.version },
        });
      }

      const allowed = ALLOWED_TRANSITIONS[charter.status] ?? [];
      if (!allowed.includes(dto.toStatus)) {
        throw new ConflictException({
          code: CHARTER_ERROR_CODES.INVALID_TRANSITION,
          message: `Cannot transition charter from ${charter.status} to ${dto.toStatus}.`,
          details: { from: charter.status, to: dto.toStatus, allowed },
        });
      }

      if (dto.toStatus === CharterStatus.SUBMITTED) {
        this.assertAllSectionsComplete(charter);
        await this.assertTermsStillAccepted(charter, actor);
        await this.assertConductCompliance(actor, charter.tenantId, charter.conductAcceptanceId);
      }

      if (dto.toStatus === CharterStatus.APPROVED && !actor.permissions?.includes('charter:approve')) {
        throw new ForbiddenException({
          code: CHARTER_ERROR_CODES.FORBIDDEN,
          message: 'Actor is not permitted to approve charters.',
        });
      }

      const updated = await this.charterRepository.manager.transaction(async (manager) => {
        const result = await manager
          .createQueryBuilder()
          .update(ProjectCharter)
          .set({
            status: dto.toStatus,
            version: () => '"version" + 1',
            updatedBy: actor.userId,
            updatedAt: new Date(),
          })
          .where('id = :id', { id: charterId })
          .andWhere('version = :version', { version: charter.version })
          .andWhere('status = :status', { status: charter.status })
          .execute();

        if (result.affected === 0) {
          throw new ConflictException({
            code: CHARTER_ERROR_CODES.STALE_TRANSITION,
            message: 'Charter state changed concurrently; refresh and retry.',
          });
        }

        await manager.save(CharterAuditEvent, {
          id: randomUUID(),
          charterId,
          tenantId: charter.tenantId,
          actorId: actor.userId,
          action: 'charter.transitioned',
          fromStatus: charter.status,
          toStatus: dto.toStatus,
          version: charter.version + 1,
          metadata: { reason: dto.reason ?? null },
        });

        return manager.findOne(ProjectCharter, {
          where: { id: charterId },
          relations: ['sections'],
        });
      });

      if (!updated) {
        throw new NotFoundException({
          code: CHARTER_ERROR_CODES.NOT_FOUND,
          message: 'Project charter not found.',
        });
      }

      this.metricsService.recordTransition(charter.tenantId, charter.status, dto.toStatus);
      await this.eventsService.emitCharterTransitioned({
        charterId,
        tenantId: charter.tenantId,
        actorId: actor.userId,
        fromStatus: charter.status,
        toStatus: dto.toStatus,
        version: updated.version,
      });

      this.logger.log(
        `Charter transitioned charterId=${charterId} from=${charter.status} to=${dto.toStatus} actorId=${actor.userId}`,
      );

      return this.redact(updated);
    });
  }

  async getAuditTrail(charterId: string, actor: RequestActor): Promise<CharterAuditEvent[]> {
    this.assertAuthenticated(actor);

    const charter = await this.charterRepository.findOne({ where: { id: charterId } });
    if (!charter) {
      throw new NotFoundException({
        code: CHARTER_ERROR_CODES.NOT_FOUND,
        message: 'Project charter not found.',
      });
    }

    this.assertTenantScope(actor, charter.tenantId);
    this.assertCanRead(actor, charter);

    const events = await this.auditRepository.find({
      where: { charterId, tenantId: charter.tenantId },
      order: { createdAt: 'ASC' },
    });

    return events.map((event) => ({
      ...event,
      metadata: this.redactMetadata(event.metadata),
    }));
  }

  // ---------------------------------------------------------------------------
  // Authorization (deny-by-default, tenant-scoped)
  // ---------------------------------------------------------------------------

  private assertAuthenticated(actor: RequestActor): void {
    if (!actor || !actor.userId || !actor.tenantId) {
      throw new UnauthorizedException({
        code: CHARTER_ERROR_CODES.FORBIDDEN,
        message: 'Authentication is required.',
      });
    }
  }

  private assertTenantScope(actor: RequestActor, tenantId: string): void {
    if (!tenantId || actor.tenantId !== tenantId) {
      throw new ForbiddenException({
        code: CHARTER_ERROR_CODES.TENANT_MISMATCH,
        message: 'Access to this tenant is not permitted.',
      });
    }
  }

  private hasPermission(actor: RequestActor, permission: string): boolean {
    return Array.isArray(actor.permissions) && actor.permissions.includes(permission);
  }

  private assertCanCreate(actor: RequestActor): void {
    if (!this.hasPermission(actor, 'charter:create')) {
      throw new ForbiddenException({
        code: CHARTER_ERROR_CODES.FORBIDDEN,
        message: 'Actor is not permitted to create project charters.',
      });
    }
  }

  private assertCanList(actor: RequestActor): void {
    if (!this.hasPermission(actor, 'charter:read') && !this.hasPermission(actor, 'charter:manage')) {
      throw new ForbiddenException({
        code: CHARTER_ERROR_CODES.FORBIDDEN,
        message: 'Actor is not permitted to list project charters.',
      });
    }
  }

  private assertCanRead(actor: RequestActor, charter: ProjectCharter): void {
    const isOwner = charter.createdBy === actor.userId;
    if (
      !isOwner &&
      !this.hasPermission(actor, 'charter:read') &&
      !this.hasPermission(actor, 'charter:manage')
    ) {
      throw new ForbiddenException({
        code: CHARTER_ERROR_CODES.FORBIDDEN,
        message: 'Actor is not permitted to read this project charter.',
      });
    }
  }

  private assertCanEdit(actor: RequestActor, charter: ProjectCharter): void {
    const isOwner = charter.createdBy === actor.userId;
    if (!isOwner && !this.hasPermission(actor, 'charter:manage')) {
      throw new ForbiddenException({
        code: CHARTER_ERROR_CODES.FORBIDDEN,
        message: 'Actor is not permitted to edit this project charter.',
      });
    }
  }

  private assertCanTransition(
    actor: RequestActor,
    charter: ProjectCharter,
    toStatus: CharterStatus,
  ): void {
    const isOwner = charter.createdBy === actor.userId;
    const canManage = this.hasPermission(actor, 'charter:manage');

    if (toStatus === CharterStatus.APPROVED || toStatus === CharterStatus.UNDER_REVIEW) {
      if (!this.hasPermission(actor, 'charter:approve') && !canManage) {
        throw new ForbiddenException({
          code: CHARTER_ERROR_CODES.FORBIDDEN,
          message: 'Actor is not permitted to perform this charter transition.',
        });
      }
      return;
    }

    if (!isOwner && !canManage) {
      throw new ForbiddenException({
        code: CHARTER_ERROR_CODES.FORBIDDEN,
        message: 'Actor is not permitted to transition this project charter.',
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------

  private validateCreateInput(dto: CreateProjectCharterDto): void {
    if (!dto.tenantId || !dto.projectId) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.INVALID_SECTION,
        message: 'tenantId and projectId are required.',
      });
    }
    if (!dto.title || dto.title.trim().length === 0) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.INVALID_SECTION,
        message: 'Charter title is required.',
      });
    }
    if (dto.title.length > MAX_TITLE_LENGTH) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.INVALID_SECTION,
        message: `Charter title must be at most ${MAX_TITLE_LENGTH} characters.`,
      });
    }
    if (dto.summary && dto.summary.length > MAX_SUMMARY_LENGTH) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.INVALID_SECTION,
        message: `Charter summary must be at most ${MAX_SUMMARY_LENGTH} characters.`,
      });
    }
    if (!dto.acceptedTermsVersion) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_REQUIRED,
        message: 'An accepted terms and conditions version is required.',
      });
    }
  }

  private validateSectionContent(content: unknown): void {
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.INVALID_SECTION,
        message: 'Section content must be a non-empty string.',
      });
    }
    if (content.length > MAX_SECTION_CONTENT_LENGTH) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.INVALID_SECTION,
        message: `Section content must be at most ${MAX_SECTION_CONTENT_LENGTH} characters.`,
      });
    }
  }

  private assertAllSectionsComplete(charter: ProjectCharter): void {
    const sections = charter.sections ?? [];
    const missing = REQUIRED_CHARTER_SECTIONS.filter((key) => {
      const section = sections.find((s) => s.sectionKey === key);
      return !section || !section.completed || !section.content || section.content.trim().length === 0;
    });

    if (missing.length > 0) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.MISSING_SECTION,
        message: 'All required charter sections must be completed before submission.',
        details: { missing },
      });
    }
  }

  private isSectionComplete(content: string): boolean {
    return typeof content === 'string' && content.trim().length > 0;
  }

  private defaultSectionContent(key: CharterSectionKey, dto: CreateProjectCharterDto): string {
    if (key === CharterSectionKey.ACCEPTED_TERMS) {
      return `Accepted terms version: ${dto.acceptedTermsVersion}`;
    }
    return '';
  }

  private sanitizeMetadata(metadata?: Record<string, unknown>): Record<string, unknown> | null {
    if (!metadata) {
      return null;
    }
    const blocked = ['password', 'secret', 'token', 'privateKey', 'ssn', 'email', 'phone'];
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(metadata)) {
      if (blocked.some((b) => key.toLowerCase().includes(b.toLowerCase()))) {
        continue;
      }
      sanitized[key] = value;
    }
    return Object.keys(sanitized).length > 0 ? sanitized : null;
  }

  private redactMetadata(metadata?: Record<string, unknown> | null): Record<string, unknown> | null {
    return this.sanitizeMetadata(metadata ?? undefined);
  }

  private redact(charter: ProjectCharter): ProjectCharter {
    return {
      ...charter,
      metadata: this.redactMetadata(charter.metadata),
    } as ProjectCharter;
  }

  // ---------------------------------------------------------------------------
  // External dependency validation
  // ---------------------------------------------------------------------------

  private async resolveAcceptedTermsVersion(
    dto: CreateProjectCharterDto,
    actor: RequestActor,
  ): Promise<{ id: string; version: string }> {
    let terms: { id: string; version: string; active?: boolean } | null = null;
    try {
      terms = await this.termsConditionsService.getVersion(dto.acceptedTermsVersion);
    } catch (error) {
      this.logger.warn(
        `Terms version lookup failed version=${dto.acceptedTermsVersion} error=${(error as Error).message}`,
      );
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_UNKNOWN,
        message: 'The accepted terms and conditions version could not be verified.',
      });
    }

    if (!terms) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_UNKNOWN,
        message: 'The accepted terms and conditions version does not exist.',
      });
    }

    let accepted = false;
    try {
      accepted = await this.termsConditionsService.hasAcceptedVersion(
        actor.userId,
        dto.tenantId,
        terms.version,
      );
    } catch (error) {
      this.logger.warn(
        `Terms acceptance lookup failed version=${terms.version} error=${(error as Error).message}`,
      );
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_NOT_ACCEPTED,
        message: 'Terms acceptance could not be verified.',
      });
    }

    if (!accepted) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_NOT_ACCEPTED,
        message: 'The actor has not accepted the specified terms and conditions version.',
      });
    }

    return { id: terms.id, version: terms.version };
  }

  private async assertTermsStillAccepted(charter: ProjectCharter, actor: RequestActor): Promise<void> {
    let accepted = false;
    try {
      accepted = await this.termsConditionsService.hasAcceptedVersion(
        actor.userId,
        charter.tenantId,
        charter.acceptedTermsVersion,
      );
    } catch (error) {
      this.logger.warn(
        `Terms re-validation failed charterId=${charter.id} error=${(error as Error).message}`,
      );
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_NOT_ACCEPTED,
        message: 'Terms acceptance could not be verified.',
      });
    }

    if (!accepted) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.TERMS_VERSION_NOT_ACCEPTED,
        message: 'The accepted terms and conditions version is no longer valid for this actor.',
      });
    }
  }

  private async assertConductCompliance(
    actor: RequestActor,
    tenantId: string,
    conductAcceptanceId?: string | null,
  ): Promise<void> {
    let result: { compliant: boolean; reason?: string } | null = null;
    try {
      result = await this.capstoneConductService.checkCompliance({
        userId: actor.userId,
        tenantId,
        acceptanceId: conductAcceptanceId ?? undefined,
      });
    } catch (error) {
      this.logger.warn(
        `Conduct compliance check failed tenantId=${tenantId} error=${(error as Error).message}`,
      );
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.CONDUCT_NOT_ACCEPTED,
        message: 'Conduct compliance could not be verified.',
      });
    }

    if (!result || !result.compliant) {
      throw new BadRequestException({
        code: CHARTER_ERROR_CODES.CONDUCT_POLICY_VIOLATION,
        message: result?.reason ?? 'Actor does not meet capstone conduct requirements.',
      });
    }
  }
}