import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProjectTeamAuditLog } from './entities/project-team-audit-log.entity';

/**
 * Actions that can be recorded in the project-teams audit trail.
 * Only non-sensitive, structural actions are permitted here.
 */
export enum ProjectTeamAuditAction {
  TEAM_FORMATION_REQUESTED = 'team_formation_requested',
  TEAM_FORMATION_WITHDRAWN = 'team_formation_withdrawn',
  TEAM_FORMATION_EXPIRED = 'team_formation_expired',
  INVITATION_SENT = 'invitation_sent',
  INVITATION_ACCEPTED = 'invitation_accepted',
  INVITATION_DECLINED = 'invitation_declined',
  INVITATION_REVOKED = 'invitation_revoked',
  INVITATION_EXPIRED = 'invitation_expired',
  MEMBER_APPROVED = 'member_approved',
  SUPERVISOR_APPROVED = 'supervisor_approved',
  TEAM_ACTIVATED = 'team_activated',
  TEAM_ACTIVATION_REJECTED = 'team_activation_rejected',
  ROLE_ASSIGNED = 'role_assigned',
  ROLE_REVOKED = 'role_revoked',
  ROLE_DEFINED = 'role_defined',
  ROLE_UPDATED = 'role_updated',
  ROLE_DELETED = 'role_deleted',
  MEMBER_REMOVED = 'member_removed',
}

/**
 * Entity types that may be referenced by an audit record.
 */
export enum ProjectTeamAuditEntityType {
  TEAM_FORMATION_REQUEST = 'team_formation_request',
  TEAM_INVITATION = 'team_invitation',
  TEAM_MEMBERSHIP = 'team_membership',
  TEAM_ROLE = 'team_role',
  PROJECT_TEAM = 'project_team',
}

export interface ProjectTeamAuditRecordInput {
  /** Tenant (organization/institution) the action occurred within. */
  tenantId: string;
  /** Actor who performed the action. */
  actorId: string;
  /** Role the actor held at the time of the action. */
  actorRole: string;
  /** Structural action performed. */
  action: ProjectTeamAuditAction;
  /** Type of entity the action targeted. */
  entityType: ProjectTeamAuditEntityType;
  /** Identifier of the entity the action targeted. */
  entityId: string;
  /** Optional project linkage for filtering/observability. */
  projectId?: string | null;
  /** Optional correlation id for tracing a request across services. */
  correlationId?: string | null;
}

/**
 * Fields that must never be persisted in audit records.
 * These are stripped defensively if a caller passes a broader object.
 */
const FORBIDDEN_AUDIT_FIELDS = [
  'proposal',
  'proposalContent',
  'proposalText',
  'research',
  'researchContent',
  'researchData',
  'identity',
  'identityDocument',
  'identityNumber',
  'safety',
  'safetyReport',
  'safetyConcerns',
  'financial',
  'financialData',
  'paymentDetails',
  'bankAccount',
  'credentials',
  'password',
  'token',
  'secret',
  'email',
  'phone',
  'address',
  'dateOfBirth',
  'ssn',
  'nationalId',
] as const;

/**
 * Records privacy-safe audit entries for project team operations.
 *
 * The service intentionally persists only structural metadata:
 * actor, role, tenant, action, entity id, and timestamp. Private
 * proposal, research, identity, safety, and financial payloads are
 * explicitly excluded and never written to the audit store or logs.
 */
@Injectable()
export class ProjectTeamsAuditService {
  private readonly logger = new Logger(ProjectTeamsAuditService.name);

  constructor(
    @InjectRepository(ProjectTeamAuditLog)
    private readonly auditRepository: Repository<ProjectTeamAuditLog>,
  ) {}

  /**
   * Record a single audit entry. Never throws on persistence failure so
   * that audit logging cannot break the primary business flow; failures
   * are logged (without payloads) for operational alerting.
   */
  async record(input: ProjectTeamAuditRecordInput): Promise<void> {
    const sanitized = this.sanitize(input);

    try {
      const entry = this.auditRepository.create({
        tenantId: sanitized.tenantId,
        actorId: sanitized.actorId,
        actorRole: sanitized.actorRole,
        action: sanitized.action,
        entityType: sanitized.entityType,
        entityId: sanitized.entityId,
        projectId: sanitized.projectId ?? null,
        correlationId: sanitized.correlationId ?? null,
        createdAt: new Date(),
      });

      await this.auditRepository.save(entry);
    } catch (error) {
      this.logger.error(
        `Failed to persist project-team audit record for action=${sanitized.action} entityType=${sanitized.entityType} entityId=${sanitized.entityId}`,
      );
    }
  }

  /**
   * Record multiple audit entries in a single batch. Each entry is
   * sanitized independently.
   */
  async recordMany(inputs: ProjectTeamAuditRecordInput[]): Promise<void> {
    if (!inputs.length) {
      return;
    }

    const sanitized = inputs.map((input) => this.sanitize(input));

    try {
      const entries = sanitized.map((item) =>
        this.auditRepository.create({
          tenantId: item.tenantId,
          actorId: item.actorId,
          actorRole: item.actorRole,
          action: item.action,
          entityType: item.entityType,
          entityId: item.entityId,
          projectId: item.projectId ?? null,
          correlationId: item.correlationId ?? null,
          createdAt: new Date(),
        }),
      );

      await this.auditRepository.save(entries);
    } catch (error) {
      this.logger.error(
        `Failed to persist ${sanitized.length} project-team audit records`,
      );
    }
  }

  /**
   * Retrieve audit records for a tenant, optionally filtered by entity.
   * Results are ordered newest-first and bounded to prevent unbounded reads.
   */
  async findByTenant(
    tenantId: string,
    options?: {
      entityType?: ProjectTeamAuditEntityType;
      entityId?: string;
      projectId?: string;
      limit?: number;
    },
  ): Promise<ProjectTeamAuditLog[]> {
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);

    const query = this.auditRepository
      .createQueryBuilder('audit')
      .where('audit.tenantId = :tenantId', { tenantId })
      .orderBy('audit.createdAt', 'DESC')
      .take(limit);

    if (options?.entityType) {
      query.andWhere('audit.entityType = :entityType', {
        entityType: options.entityType,
      });
    }

    if (options?.entityId) {
      query.andWhere('audit.entityId = :entityId', {
        entityId: options.entityId,
      });
    }

    if (options?.projectId) {
      query.andWhere('audit.projectId = :projectId', {
        projectId: options.projectId,
      });
    }

    return query.getMany();
  }

  /**
   * Defensively strip any forbidden/private fields and validate that the
   * required structural fields are present. Only the allow-listed fields
   * are returned.
   */
  private sanitize(input: ProjectTeamAuditRecordInput): ProjectTeamAuditRecordInput {
    if (!input || typeof input !== 'object') {
      throw new Error('Invalid audit record input');
    }

    const {
      tenantId,
      actorId,
      actorRole,
      action,
      entityType,
      entityId,
      projectId,
      correlationId,
    } = input;

    if (!tenantId || !actorId || !actorRole || !action || !entityType || !entityId) {
      throw new Error(
        'Audit record requires tenantId, actorId, actorRole, action, entityType, and entityId',
      );
    }

    // Defensive check: ensure no forbidden field is present on the object.
    // This guards against callers spreading broader payloads into the input.
    for (const field of FORBIDDEN_AUDIT_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(input as unknown as Record<string, unknown>, field)) {
        this.logger.warn(
          `Stripped forbidden field "${field}" from project-team audit record for action=${action}`,
        );
      }
    }

    // Return only the allow-listed structural fields.
    return {
      tenantId,
      actorId,
      actorRole,
      action,
      entityType,
      entityId,
      projectId: projectId ?? null,
      correlationId: correlationId ?? null,
    };
  }
}