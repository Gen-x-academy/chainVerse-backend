import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable as NestInjectable,
  OnModuleInit,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Repository,
  UpdateDateColumn,
} from 'typeorm';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import { randomUUID } from 'crypto';
import { createHash } from 'crypto';

/* -------------------------------------------------------------------------- */
/* Domain constants                                                           */
/* -------------------------------------------------------------------------- */

export const PROPOSAL_EVIDENCE_ALLOWED_SCHEMES = ['ipfs', 'arweave', 'https', 's3'] as const;
export type ProposalEvidenceScheme = (typeof PROPOSAL_EVIDENCE_ALLOWED_SCHEMES)[number];

export const PROPOSAL_EVIDENCE_MAX_REFERENCE_LENGTH = 512;
export const PROPOSAL_EVIDENCE_MAX_SIZE_BYTES = 25 * 1024 * 1024; // 25 MiB
export const PROPOSAL_EVIDENCE_MIN_SIZE_BYTES = 1;
export const PROPOSAL_EVIDENCE_MAX_RETENTION_DAYS = 3650;
export const PROPOSAL_EVIDENCE_MIN_RETENTION_DAYS = 1;
export const PROPOSAL_EVIDENCE_MAX_SCAN_ATTEMPTS = 5;

export enum ProposalEvidencePurpose {
  BUDGET_JUSTIFICATION = 'budget_justification',
  TEAM_CREDENTIALS = 'team_credentials',
  TECHNICAL_SPEC = 'technical_spec',
  LEGAL_CONSENT = 'legal_consent',
  RESEARCH_DATA = 'research_data',
  OTHER = 'other',
}

export enum ProposalEvidenceConsentStatus {
  GRANTED = 'granted',
  WITHDRAWN = 'withdrawn',
  PENDING = 'pending',
}

export enum ProposalEvidenceScanState {
  PENDING = 'pending',
  SCANNING = 'scanning',
  CLEAN = 'clean',
  INFECTED = 'infected',
  FAILED = 'failed',
  SKIPPED = 'skipped',
}

export enum ProposalEvidenceAccessPolicy {
  TENANT_ONLY = 'tenant_only',
  REVIEWERS_ONLY = 'reviewers_only',
  PUBLIC_SUMMARY = 'public_summary',
}

export enum ProposalEvidenceDeletionStatus {
  ACTIVE = 'active',
  DELETION_REQUESTED = 'deletion_requested',
  DELETED = 'deleted',
  RETENTION_EXPIRED = 'retention_expired',
}

export const PROPOSAL_EVIDENCE_ERRORS = {
  INVALID_REFERENCE: 'PROPOSAL_EVIDENCE_INVALID_REFERENCE',
  INVALID_SCHEME: 'PROPOSAL_EVIDENCE_INVALID_SCHEME',
  INVALID_SIZE: 'PROPOSAL_EVIDENCE_INVALID_SIZE',
  INVALID_RETENTION: 'PROPOSAL_EVIDENCE_INVALID_RETENTION',
  CONSENT_REQUIRED: 'PROPOSAL_EVIDENCE_CONSENT_REQUIRED',
  TENANT_MISMATCH: 'PROPOSAL_EVIDENCE_TENANT_MISMATCH',
  ACCESS_DENIED: 'PROPOSAL_EVIDENCE_ACCESS_DENIED',
  NOT_FOUND: 'PROPOSAL_EVIDENCE_NOT_FOUND',
  STALE_TRANSITION: 'PROPOSAL_EVIDENCE_STALE_TRANSITION',
  SCAN_IN_PROGRESS: 'PROPOSAL_EVIDENCE_SCAN_IN_PROGRESS',
  SCAN_FAILED: 'PROPOSAL_EVIDENCE_SCAN_FAILED',
  ALREADY_DELETED: 'PROPOSAL_EVIDENCE_ALREADY_DELETED',
  DUPLICATE_ATTACHMENT: 'PROPOSAL_EVIDENCE_DUPLICATE_ATTACHMENT',
  IDEMPOTENCY_CONFLICT: 'PROPOSAL_EVIDENCE_IDEMPOTENCY_CONFLICT',
} as const;

/* -------------------------------------------------------------------------- */
/* Entities                                                                   */
/* -------------------------------------------------------------------------- */

@Entity({ name: 'proposal_evidence_attachments' })
@Index('idx_proposal_evidence_tenant_proposal', ['tenantId', 'proposalId'])
@Index('idx_proposal_evidence_integrity', ['tenantId', 'integrityHash'])
@Index('idx_proposal_evidence_deletion', ['deletionStatus', 'retentionExpiresAt'])
@Index('idx_proposal_evidence_scan', ['scanState', 'scanAttempts'])
@Index('uq_proposal_evidence_idempotency', ['tenantId', 'idempotencyKey'], { unique: true })
export class ProposalEvidenceAttachmentEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'proposal_id', type: 'uuid' })
  proposalId!: string;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy!: string;

  @Column({ name: 'reference_scheme', type: 'varchar', length: 32 })
  referenceScheme!: ProposalEvidenceScheme;

  @Column({ name: 'reference_uri', type: 'varchar', length: PROPOSAL_EVIDENCE_MAX_REFERENCE_LENGTH })
  referenceUri!: string;

  @Column({ name: 'display_name', type: 'varchar', length: 200 })
  displayName!: string;

  @Column({ name: 'purpose', type: 'varchar', length: 64 })
  purpose!: ProposalEvidencePurpose;

  @Column({ name: 'consent_status', type: 'varchar', length: 32 })
  consentStatus!: ProposalEvidenceConsentStatus;

  @Column({ name: 'consent_record_id', type: 'varchar', length: 128, nullable: true })
  consentRecordId!: string | null;

  @Column({ name: 'consent_granted_at', type: 'timestamptz', nullable: true })
  consentGrantedAt!: Date | null;

  @Column({ name: 'scan_state', type: 'varchar', length: 32, default: ProposalEvidenceScanState.PENDING })
  scanState!: ProposalEvidenceScanState;

  @Column({ name: 'scan_attempts', type: 'int', default: 0 })
  scanAttempts!: number;

  @Column({ name: 'scan_last_error_code', type: 'varchar', length: 64, nullable: true })
  scanLastErrorCode!: string | null;

  @Column({ name: 'scan_completed_at', type: 'timestamptz', nullable: true })
  scanCompletedAt!: Date | null;

  @Column({ name: 'access_policy', type: 'varchar', length: 32, default: ProposalEvidenceAccessPolicy.TENANT_ONLY })
  accessPolicy!: ProposalEvidenceAccessPolicy;

  @Column({ name: 'retention_days', type: 'int' })
  retentionDays!: number;

  @Column({ name: 'retention_expires_at', type: 'timestamptz' })
  retentionExpiresAt!: Date;

  @Column({ name: 'integrity_hash', type: 'varchar', length: 128 })
  integrityHash!: string;

  @Column({ name: 'integrity_algorithm', type: 'varchar', length: 32, default: 'sha256' })
  integrityAlgorithm!: string;

  @Column({ name: 'size_bytes', type: 'bigint' })
  sizeBytes!: string;

  @Column({ name: 'content_type', type: 'varchar', length: 128, nullable: true })
  contentType!: string | null;

  @Column({ name: 'integrity_metadata', type: 'jsonb', default: () => "'{}'" })
  integrityMetadata!: Record<string, unknown>;

  @Column({ name: 'deletion_status', type: 'varchar', length: 32, default: ProposalEvidenceDeletionStatus.ACTIVE })
  deletionStatus!: ProposalEvidenceDeletionStatus;

  @Column({ name: 'deletion_requested_at', type: 'timestamptz', nullable: true })
  deletionRequestedAt!: Date | null;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 128, nullable: true })
  idempotencyKey!: string | null;

  @Column({ name: 'version', type: 'int', default: 1 })
  version!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity({ name: 'proposal_evidence_audit_events' })
@Index('idx_proposal_evidence_audit_tenant', ['tenantId', 'attachmentId'])
export class ProposalEvidenceAuditEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'attachment_id', type: 'uuid', nullable: true })
  attachmentId!: string | null;

  @Column({ name: 'proposal_id', type: 'uuid', nullable: true })
  proposalId!: string | null;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null;

  @Column({ name: 'action', type: 'varchar', length: 64 })
  action!: string;

  @Column({ name: 'outcome', type: 'varchar', length: 32 })
  outcome!: string;

  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'metadata', type: 'jsonb', default: () => "'{}'" })
  metadata!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}

/* -------------------------------------------------------------------------- */
/* DTOs                                                                       */
/* -------------------------------------------------------------------------- */

export class CreateProposalEvidenceDto {
  @ApiProperty({ enum: PROPOSAL_EVIDENCE_ALLOWED_SCHEMES, description: 'Constrained reference scheme' })
  @IsIn(PROPOSAL_EVIDENCE_ALLOWED_SCHEMES)
  referenceScheme!: ProposalEvidenceScheme;

  @ApiProperty({ maxLength: PROPOSAL_EVIDENCE_MAX_REFERENCE_LENGTH })
  @IsString()
  @MaxLength(PROPOSAL_EVIDENCE_MAX_REFERENCE_LENGTH)
  referenceUri!: string;

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  displayName!: string;

  @ApiProperty({ enum: ProposalEvidencePurpose })
  @IsEnum(ProposalEvidencePurpose)
  purpose!: ProposalEvidencePurpose;

  @ApiProperty({ enum: ProposalEvidenceConsentStatus })
  @IsEnum(ProposalEvidenceConsentStatus)
  consentStatus!: ProposalEvidenceConsentStatus;

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  consentRecordId?: string;

  @ApiProperty({ enum: ProposalEvidenceAccessPolicy })
  @IsEnum(ProposalEvidenceAccessPolicy)
  accessPolicy!: ProposalEvidenceAccessPolicy;

  @ApiProperty({ minimum: PROPOSAL_EVIDENCE_MIN_RETENTION_DAYS, maximum: PROPOSAL_EVIDENCE_MAX_RETENTION_DAYS })
  @Type(() => Number)
  @IsInt()
  @Min(PROPOSAL_EVIDENCE_MIN_RETENTION_DAYS)
  @Max(PROPOSAL_EVIDENCE_MAX_RETENTION_DAYS)
  retentionDays!: number;

  @ApiProperty({ description: 'SHA-256 hex digest of the referenced artifact' })
  @IsString()
  @MaxLength(128)
  integrityHash!: string;

  @ApiPropertyOptional({ default: 'sha256' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  integrityAlgorithm?: string;

  @ApiProperty({ minimum: PROPOSAL_EVIDENCE_MIN_SIZE_BYTES, maximum: PROPOSAL_EVIDENCE_MAX_SIZE_BYTES })
  @Type(() => Number)
  @IsInt()
  @Min(PROPOSAL_EVIDENCE_MIN_SIZE_BYTES)
  @Max(PROPOSAL_EVIDENCE_MAX_SIZE_BYTES)
  sizeBytes!: number;

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  contentType?: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  integrityMetadata?: Record<string, unknown>;
}

export class ProposalEvidenceResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  tenantId!: string;

  @ApiProperty()
  proposalId!: string;

  @ApiProperty()
  referenceScheme!: ProposalEvidenceScheme;

  @ApiProperty()
  referenceUri!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ enum: ProposalEvidencePurpose })
  purpose!: ProposalEvidencePurpose;

  @ApiProperty({ enum: ProposalEvidenceConsentStatus })
  consentStatus!: ProposalEvidenceConsentStatus;

  @ApiProperty({ enum: ProposalEvidenceScanState })
  scanState!: ProposalEvidenceScanState;

  @ApiProperty({ enum: ProposalEvidenceAccessPolicy })
  accessPolicy!: ProposalEvidenceAccessPolicy;

  @ApiProperty()
  retentionDays!: number;

  @ApiProperty()
  retentionExpiresAt!: string;

  @ApiProperty()
  integrityHash!: string;

  @ApiProperty()
  integrityAlgorithm!: string;

  @ApiProperty()
  sizeBytes!: string;

  @ApiProperty({ enum: ProposalEvidenceDeletionStatus })
  deletionStatus!: ProposalEvidenceDeletionStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

/* -------------------------------------------------------------------------- */
/* Request context & guards                                                   */
/* -------------------------------------------------------------------------- */

export interface ProposalEvidenceRequestContext {
  tenantId: string;
  userId: string;
  roles: string[];
  requestId?: string;
}

export const PROPOSAL_EVIDENCE_ROLES_KEY = 'proposal_evidence_roles';

export const RequireProposalEvidenceRoles = (...roles: string[]) =>
  SetMetadata(PROPOSAL_EVIDENCE_ROLES_KEY, roles);

export const PROPOSAL_EVIDENCE_ATTACH_ROLES = ['proposal:write', 'proposal:owner', 'tenant:admin'];
export const PROPOSAL_EVIDENCE_READ_ROLES = ['proposal:read', 'proposal:write', 'proposal:owner', 'tenant:admin', 'reviewer'];
export const PROPOSAL_EVIDENCE_DELETE_ROLES = ['proposal:write', 'proposal:owner', 'tenant:admin'];

@NestInjectable()
export class ProposalEvidenceAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const tenantId = request.headers['x-tenant-id'];
    const userId = request.headers['x-user-id'];
    const rolesHeader = request.headers['x-user-roles'];

    if (!tenantId || typeof tenantId !== 'string' || !userId || typeof userId !== 'string') {
      throw new UnauthorizedException({
        code: PROPOSAL_EVIDENCE_ERRORS.ACCESS_DENIED,
        message: 'Missing tenant or user identity headers.',
      });
    }

    const roles = typeof rolesHeader === 'string'
      ? rolesHeader.split(',').map((r) => r.trim()).filter(Boolean)
      : [];

    const requiredRoles = this.reflector.getAllAndOverride<string[]>(PROPOSAL_EVIDENCE_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (requiredRoles && requiredRoles.length > 0) {
      const allowed = roles.some((role) => requiredRoles.includes(role));
      if (!allowed) {
        throw new ForbiddenException({
          code: PROPOSAL_EVIDENCE_ERRORS.ACCESS_DENIED,
          message: 'Insufficient role for proposal evidence operation.',
        });
      }
    }

    const ctx: ProposalEvidenceRequestContext = {
      tenantId,
      userId,
      roles,
      requestId: typeof request.headers['x-request-id'] === 'string' ? request.headers['x-request-id'] : undefined,
    };
    request.proposalEvidenceContext = ctx;
    return true;
  }
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                         */
/* -------------------------------------------------------------------------- */

const REFERENCE_PATTERNS: Record<ProposalEvidenceScheme, RegExp> = {
  ipfs: /^ipfs:\/\/[a-zA-Z0-9]{46,64}(\/.*)?$/,
  arweave: /^ar:\/\/[a-zA-Z0-9_-]{43}(\/.*)?$/,
  https: /^https:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/[^\s]*)?$/,
  s3: /^s3:\/\/[a-z0-9][a-z0-9.-]{1,61}\/[^\s]+$/,
};

export function validateReference(scheme: ProposalEvidenceScheme, uri: string): void {
  if (!PROPOSAL_EVIDENCE_ALLOWED_SCHEMES.includes(scheme)) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.INVALID_SCHEME,
      message: `Unsupported reference scheme: ${scheme}`,
    });
  }
  if (!uri || uri.length > PROPOSAL_EVIDENCE_MAX_REFERENCE_LENGTH) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.INVALID_REFERENCE,
      message: 'Reference URI is missing or exceeds maximum length.',
    });
  }
  const pattern = REFERENCE_PATTERNS[scheme];
  if (!pattern.test(uri)) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.INVALID_REFERENCE,
      message: `Reference URI does not match allowed pattern for scheme ${scheme}.`,
    });
  }
}

export function validateSize(sizeBytes: number): void {
  if (!Number.isInteger(sizeBytes) || sizeBytes < PROPOSAL_EVIDENCE_MIN_SIZE_BYTES || sizeBytes > PROPOSAL_EVIDENCE_MAX_SIZE_BYTES) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.INVALID_SIZE,
      message: `Evidence size must be between ${PROPOSAL_EVIDENCE_MIN_SIZE_BYTES} and ${PROPOSAL_EVIDENCE_MAX_SIZE_BYTES} bytes.`,
    });
  }
}

export function validateRetention(retentionDays: number): void {
  if (!Number.isInteger(retentionDays) || retentionDays < PROPOSAL_EVIDENCE_MIN_RETENTION_DAYS || retentionDays > PROPOSAL_EVIDENCE_MAX_RETENTION_DAYS) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.INVALID_RETENTION,
      message: `Retention must be between ${PROPOSAL_EVIDENCE_MIN_RETENTION_DAYS} and ${PROPOSAL_EVIDENCE_MAX_RETENTION_DAYS} days.`,
    });
  }
}

export function validateConsent(status: ProposalEvidenceConsentStatus, recordId?: string): void {
  if (status === ProposalEvidenceConsentStatus.GRANTED && !recordId) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.CONSENT_REQUIRED,
      message: 'A consent record id is required when consent status is granted.',
    });
  }
}

export function normalizeIntegrityHash(hash: string, algorithm = 'sha256'): string {
  const normalized = hash.trim().toLowerCase();
  if (algorithm === 'sha256' && !/^[a-f0-9]{64}$/.test(normalized)) {
    throw new BadRequestException({
      code: PROPOSAL_EVIDENCE_ERRORS.INVALID_REFERENCE,
      message: 'Integrity hash must be a valid SHA-256 hex digest.',
    });
  }
  return normalized;
}

export function computeRetentionExpiry(retentionDays: number, from: Date = new Date()): Date {
  const expiry = new Date(from.getTime());
  expiry.setUTCDate(expiry.getUTCDate() + retentionDays);
  return expiry;
}

/* -------------------------------------------------------------------------- */
/* Audit service                                                              */
/* -------------------------------------------------------------------------- */

@Injectable()
export class ProposalEvidenceAuditService {
  constructor(
    @InjectRepository(ProposalEvidenceAuditEntity)
    private readonly auditRepo: Repository<ProposalEvidenceAuditEntity>,
  ) {}

  async record(input: {
    tenantId: string;
    attachmentId?: string | null;
    proposalId?: string | null;
    actorId?: string | null;
    action: string;
    outcome: 'success' | 'failure';
    errorCode?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    // Privacy-safe: never persist raw reference URIs, hashes, or consent payloads.
    const safeMetadata: Record<string, unknown> = {};
    if (input.metadata) {
      for (const [key, value] of Object.entries(input.metadata)) {
        if (['referenceUri', 'integrityHash', 'consentRecordId', 'contentType'].includes(key)) continue;
        if (typeof value === 'string' && value.length > 128) continue;
        safeMetadata[key] = value;
      }
    }
    await this.auditRepo.insert({
      tenantId: input.tenantId,
      attachmentId: input.attachmentId ?? null,
      proposalId: input.proposalId ?? null,
      actorId: input.actorId ?? null,
      action: input.action,
      outcome: input.outcome,
      errorCode: input.errorCode ?? null,
      metadata: safeMetadata,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Service                                                                    */
/* -------------------------------------------------------------------------- */

@Injectable()
export class ProposalEvidenceService {
  constructor(
    @InjectRepository(ProposalEvidenceAttachmentEntity)
    private readonly repo: Repository<ProposalEvidenceAttachmentEntity>,
    private readonly audit: ProposalEvidenceAuditService,
  ) {}

  async attach(
    ctx: ProposalEvidenceRequestContext,
    proposalId: string,
    dto: CreateProposalEvidenceDto,
    idempotencyKey?: string,
  ): Promise<ProposalEvidenceResponseDto> {
    validateReference(dto.referenceScheme, dto.referenceUri);
    validateSize(dto.sizeBytes);
    validateRetention(dto.retentionDays);
    validateConsent(dto.consentStatus, dto.consentRecordId);
    const integrityHash = normalizeIntegrityHash(dto.integrityHash, dto.integrityAlgorithm ?? 'sha256');

    if (idempotencyKey) {
      const existing = await this.repo.findOne({
        where: { tenantId: ctx.tenantId, idempotencyKey },
      });
      if (existing) {
        if (existing.proposalId !== proposalId || existing.integrityHash !== integrityHash) {
          throw new ConflictException({
            code: PROPOSAL_EVIDENCE_ERRORS.IDEMPOTENCY_CONFLICT,
            message: 'Idempotency key was already used with different attachment parameters.',
          });
        }
        return this.toResponse(existing);
      }
    }

    const duplicate = await this.repo.findOne({
      where: {
        tenantId: ctx.tenantId,
        proposalId,
        integrityHash,
        deletionStatus: ProposalEvidenceDeletionStatus.ACTIVE,
      },
    });
    if (duplicate) {
      throw new ConflictException({
        code: PROPOSAL_EVIDENCE_ERRORS.DUPLICATE_ATTACHMENT,
        message: 'An active attachment with the same integrity hash already exists for this proposal.',
      });
    }

    const now = new Date();
    const entity = this.repo.create({
      tenantId: ctx.tenantId,
      proposalId,
      createdBy: ctx.userId,
      referenceScheme: dto.referenceScheme,
      referenceUri: dto.referenceUri,
      displayName: dto.displayName,
      purpose: dto.purpose,
      consentStatus: dto.consentStatus,
      consentRecordId: dto.consentRecordId ?? null,
      consentGrantedAt: dto.consentStatus === ProposalEvidenceConsentStatus.GRANTED ? now : null,
      scanState: ProposalEvidenceScanState.PENDING,
      scanAttempts: 0,
      accessPolicy: dto.accessPolicy,
      retentionDays: dto.retentionDays,
      retentionExpiresAt: computeRetentionExpiry(dto.retentionDays, now),
      integrityHash,
      integrityAlgorithm: dto.integrityAlgorithm ?? 'sha256',
      sizeBytes: String(dto.sizeBytes),
      contentType: dto.contentType ?? null,
      integrityMetadata: dto.integrityMetadata ?? {},
      deletionStatus: ProposalEvidenceDeletionStatus.ACTIVE,
      idempotencyKey: idempotencyKey ?? null,
    });

    try {
      const saved = await this.repo.save(entity);
      await this.audit.record({
        tenantId: ctx.tenantId,
        attachmentId: saved.id,
        proposalId,
        actorId: ctx.userId,
        action: 'proposal_evidence.attach',
        outcome: 'success',
        metadata: { purpose: dto.purpose, accessPolicy: dto.accessPolicy, scanState: saved.scanState },
      });
      return this.toResponse(saved);
    } catch (err: any) {
      if (err?.code === '23505' || err?.driverError?.code === '23505') {
        throw new ConflictException({
          code: PROPOSAL_EVIDENCE_ERRORS.DUPLICATE_ATTACHMENT,
          message: 'Duplicate attachment detected.',
        });
      }
      await this.audit.record({
        tenantId: ctx.tenantId,
        proposalId,
        actorId: ctx.userId,
        action: 'proposal_evidence.attach',
        outcome: 'failure',
        errorCode: 'PERSISTENCE_ERROR',
      });
      throw err;
    }
  }

  async list(ctx: ProposalEvidenceRequestContext, proposalId: string): Promise<ProposalEvidenceResponseDto[]> {
    const rows = await this.repo.find({
      where: { tenantId: ctx.tenantId, proposalId },
      order: { createdAt: 'DESC' },
    });
    return rows.map((r) => this.toResponse(r));
  }

  async get(ctx: ProposalEvidenceRequestContext, proposalId: string, attachmentId: string): Promise<ProposalEvidenceResponseDto> {
    const entity = await this.repo.findOne({
      where: { id: attachmentId, tenantId: ctx.tenantId, proposalId },
    });
    if (!entity) {
      throw new NotFoundException({
        code: PROPOSAL_EVIDENCE_ERRORS.NOT_FOUND,
        message: 'Proposal evidence attachment not found.',
      });
    }
    this.assertAccess(ctx, entity);
    return this.toResponse(entity);
  }

  async requestDeletion(
    ctx: ProposalEvidenceRequestContext,
    proposalId: string,
    attachmentId: string,
    idempotencyKey?: string,
  ): Promise<ProposalEvidenceResponseDto> {
    const entity = await this.repo.findOne({
      where: { id: attachmentId, tenantId: ctx.tenantId, proposalId },
    });
    if (!entity) {
      throw new NotFoundException({
        code: PROPOSAL_EVIDENCE_ERRORS.NOT_FOUND,
        message: 'Proposal evidence attachment not found.',
      });
    }
    if (entity.deletionStatus === ProposalEvidenceDeletionStatus.DELETED) {
      if (idempotencyKey && entity.idempotencyKey === idempotencyKey) {
        return this.toResponse(entity);
      }
      throw new ConflictException({
        code: PROPOSAL_EVIDENCE_ERRORS.ALREADY_DELETED,
        message: 'Attachment is already deleted.',
      });
    }
    if (entity.deletionStatus === ProposalEvidenceDeletionStatus.DELETION_REQUESTED) {
      return this.toResponse(entity);
    }

    const result = await this.repo
      .createQueryBuilder()
      .update(ProposalEvidenceAttachmentEntity)
      .set({
        deletionStatus: ProposalEvidenceDeletionStatus.DELETION_REQUESTED,
        deletionRequestedAt: new Date(),
        version: () => 'version + 1',
      })
      .where('id = :id', { id: attachmentId })
      .andWhere('tenant_id = :tenantId', { tenantId: ctx.tenantId })
      .andWhere('deletion_status = :active', { active: ProposalEvidenceDeletionStatus.ACTIVE })
      .execute();

    if (result.affected === 0) {
      const refreshed = await this.repo.findOne({ where: { id: attachmentId, tenantId: ctx.tenantId } });
      if (refreshed && refreshed.deletionStatus === ProposalEvidenceDeletionStatus.DELETION_REQUESTED) {
        return this.toResponse(refreshed);
      }
      throw new ConflictException({
        code: PROPOSAL_EVIDENCE_ERRORS.STALE_TRANSITION,
        message: 'Attachment state changed concurrently; retry the deletion request.',
      });
    }

    const updated = await this.repo.findOneOrFail({ where: { id: attachmentId, tenantId: ctx.tenantId } });
    await this.audit.record({
      tenantId: ctx.tenantId,
      attachmentId,
      proposalId,
      actorId: ctx.userId,
      action: 'proposal_evidence.delete_requested',
      outcome: 'success',
    });
    return this.toResponse(updated);
  }

  async claimPendingScans(limit = 20): Promise<ProposalEvidenceAttachmentEntity[]> {
    const rows = await this.repo
      .createQueryBuilder('e')
      .where('e.scan_state = :pending', { pending: ProposalEvidenceScanState.PENDING })
      .andWhere('e.deletion_status = :active', { active: ProposalEvidenceDeletionStatus.ACTIVE })
      .andWhere('e.scan_attempts < :max', { max: PROPOSAL_EVIDENCE_MAX_SCAN_ATTEMPTS })
      .orderBy('e.created_at', 'ASC')
      .limit(limit)
      .getMany();

    const claimed: ProposalEvidenceAttachmentEntity[] = [];
    for (const row of rows) {
      const res = await this.repo
        .createQueryBuilder()
        .update(ProposalEvidenceAttachmentEntity)
        .set({ scanState: ProposalEvidenceScanState.SCANNING, scanAttempts: () => 'scan_attempts + 1' })
        .where('id = :id', { id: row.id })
        .andWhere('scan_state = :pending', { pending: ProposalEvidenceScanState.PENDING })
        .execute();
      if (res.affected === 1) {
        const refreshed = await this.repo.findOne({ where: { id: row.id } });
        if (refreshed) claimed.push(refreshed);
      }
    }
    return claimed;
  }

  async completeScan(
    attachmentId: string,
    outcome: { state: ProposalEvidenceScanState; errorCode?: string },
  ): Promise<void> {
    const allowed: ProposalEvidenceScanState[] = [
      ProposalEvidenceScanState.CLEAN,
      ProposalEvidenceScanState.INFECTED,
      ProposalEvidenceScanState.FAILED,
      ProposalEvidenceScanState.SKIPPED,
    ];
    if (!allowed.includes(outcome.state)) {
      throw new BadRequestException({
        code: PROPOSAL_EVIDENCE_ERRORS.STALE_TRANSITION,
        message: `Invalid scan completion state: ${outcome.state}`,
      });
    }
    const res = await this.repo
      .createQueryBuilder()
      .update(ProposalEvidenceAttachmentEntity)
      .set({
        scanState: outcome.state,
        scanLastErrorCode: outcome.errorCode ?? null,
        scanCompletedAt: new Date(),
      })
      .where('id = :id', { id: attachmentId })
      .andWhere('scan_state = :scanning', { scanning: ProposalEvidenceScanState.SCANNING })
      .execute();
    if (res.affected === 0) {
      throw new ConflictException({
        code: PROPOSAL_EVIDENCE_ERRORS.STALE_TRANSITION,
        message: 'Scan state transition is stale.',
      });
    }
  }

  async processRetention(now: Date = new Date(), limit = 50): Promise<number> {
    const expired = await this.repo
      .createQueryBuilder('e')
      .where('e.retention_expires_at <= :now', { now })
      .andWhere('e.deletion_status IN (:...statuses)', {
        statuses: [ProposalEvidenceDeletionStatus.ACTIVE, ProposalEvidenceDeletionStatus.DELETION_REQUESTED],
      })
      .orderBy('e.retention_expires_at', 'ASC')
      .limit(limit)
      .getMany();

    let processed = 0;
    for (const row of expired) {
      const res = await this.repo
        .createQueryBuilder()
        .update(ProposalEvidenceAttachmentEntity)
        .set({
          deletionStatus: ProposalEvidenceDeletionStatus.RETENTION_EXPIRED,
          deletedAt: now,
          version: () => 'version + 1',
        })
        .where('id = :id', { id: row.id })
        .andWhere('deletion_status IN (:...statuses)', {
          statuses: [ProposalEvidenceDeletionStatus.ACTIVE, ProposalEvidenceDeletionStatus.DELETION_REQUESTED],
        })
        .execute();
      if (res.affected === 1) {
        processed += 1;
        await this.audit.record({
          tenantId: row.tenantId,
          attachmentId: row.id,
          proposalId: row.proposalId,
          action: 'proposal_evidence.retention_expired',
          outcome: 'success',
        });
      }
    }
    return processed;
  }

  async finalizeDeletions(now: Date = new Date(), limit = 50): Promise<number> {
    const pending = await this.repo
      .createQueryBuilder('e')
      .where('e.deletion_status = :requested', { requested: ProposalEvidenceDeletionStatus.DELETION_REQUESTED })
      .orderBy('e.deletion_requested_at', 'ASC')
      .limit(limit)
      .getMany();

    let processed = 0;
    for (const row of pending) {
      const res = await this.repo
        .createQueryBuilder()
        .update(ProposalEvidenceAttachmentEntity)
        .set({
          deletionStatus: ProposalEvidenceDeletionStatus.DELETED,
          deletedAt: now,
          version: () => 'version + 1',
        })
        .where('id = :id', { id: row.id })
        .andWhere('deletion_status = :requested', { requested: ProposalEvidenceDeletionStatus.DELETION_REQUESTED })
        .execute();
      if (res.affected === 1) {
        processed += 1;
        await this.audit.record({
          tenantId: row.tenantId,
          attachmentId: row.id,
          proposalId: row.proposalId,
          action: 'proposal_evidence.deleted',
          outcome: 'success',
        });
      }
    }
    return processed;
  }

  private assertAccess(ctx: ProposalEvidenceRequestContext, entity: ProposalEvidenceAttachmentEntity): void {
    if (entity.tenantId !== ctx.tenantId) {
      throw new ForbiddenException({
        code: PROPOSAL_EVIDENCE_ERRORS.TENANT_MISMATCH,
        message: 'Cross-tenant access is not permitted.',
      });
    }
    if (entity.accessPolicy === ProposalEvidenceAccessPolicy.REVIEWERS_ONLY) {
      const allowed = ctx.roles.some((r) => ['reviewer', 'tenant