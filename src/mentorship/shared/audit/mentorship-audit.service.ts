import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import {
  MentorshipAuditEvent,
  MentorshipAuditEventDocument,
} from './mentorship-audit-event.schema';
import { MentorshipRequestContext } from '../mentorship-context';
import { MentorshipTelemetry } from '../mentorship-telemetry.service';
import { canonicalize } from '../../../common/audit/audit.service';
import { redactMetadata } from '../../../common/audit/audit-redaction';

export interface AuditEntry {
  action: string;
  tenantId?: string;
  programId?: string | null;
  subjectType: 'program' | 'form_version' | 'rule_set' | 'application' | 'reviewer' | 'audit' | string;
  subjectId: string;
  targetType?: string;
  targetId?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  metadata?: Record<string, unknown>;
  /** Supply for operations that may be retried so the row is written once. */
  dedupeKey?: string;
}

@Injectable()
export class MentorshipAuditService {
  constructor(
    @InjectModel(MentorshipAuditEvent.name)
    private readonly auditModel: Model<MentorshipAuditEventDocument>,
    private readonly telemetry: MentorshipTelemetry,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  /**
   * Records an audit row. Audit writes happen after the state change has
   * committed; a failure here is logged and counted but does not undo the
   * user's action (the state change is the source of truth, and the
   * `mentorship_audit_write_failures_total` alert covers gaps).
   */
  async record(ctx: MentorshipRequestContext, entry: AuditEntry): Promise<void> {
    try {
      const tenantId = entry.tenantId ?? ctx.tenantId ?? 'default';
      const timestamp = new Date();
      const correlationId =
        ctx.requestId ?? crypto.randomUUID();
      const previous = await this.auditModel
        .findOne({ tenantId })
        .sort({ timestamp: -1, recordedAt: -1 })
        .lean()
        .exec();
      const previousHash =
        typeof (previous as { integrityHash?: unknown } | null)?.integrityHash === 'string'
          ? (previous as { integrityHash: string }).integrityHash
          : 'GENESIS';
      const payload = {
        action: entry.action,
        actorId: ctx.user.id,
        actorRole: String(ctx.user.role),
        tenantId,
        programId: entry.programId ?? null,
        subjectType: entry.subjectType,
        subjectId: entry.subjectId,
        targetType: entry.targetType ?? entry.subjectType,
        targetId: entry.targetId ?? entry.subjectId,
        outcome: entry.outcome ?? 'success',
        requestId: ctx.requestId ?? null,
        correlationId,
        timestamp,
        dedupeKey: entry.dedupeKey,
        metadata: redactMetadata(entry.metadata ?? {}) as Record<string, unknown>,
        previousHash,
      };
      const integrityHash = this.computeIntegrityHash(payload);
      await this.auditModel.create({ ...payload, integrityHash });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return; // retried op, already audited
      this.telemetry.count('mentorship_audit_write_failures_total', { action: entry.action });
      this.telemetry.warn('mentorship.audit.write_failed', {
        action: entry.action,
        subjectId: entry.subjectId,
        error: (err as Error).message,
      });
    }
  }

  async listForSubject(subjectType: string, subjectId: string, limit = 100) {
    return this.auditModel
      .find({ subjectType, subjectId })
      .sort({ timestamp: 1, _id: 1 })
      .limit(limit)
      .lean()
      .exec();
  }

  async listForTenant(
    tenantId: string,
    options: {
      actorId?: string;
      targetType?: string;
      targetId?: string;
      correlationId?: string;
      limit?: number;
    } = {},
  ) {
    const filter: Record<string, unknown> = { tenantId };
    if (options.actorId) filter.actorId = options.actorId;
    if (options.targetType) filter.targetType = options.targetType;
    if (options.targetId) filter.targetId = options.targetId;
    if (options.correlationId) filter.correlationId = options.correlationId;
    return this.auditModel
      .find(filter)
      .sort({ timestamp: -1, _id: -1 })
      .limit(Math.min(Math.max(options.limit ?? 100, 1), 500))
      .lean()
      .exec();
  }

  async recordRead(
    ctx: MentorshipRequestContext,
    targetType: string,
    targetId: string | null = null,
  ): Promise<void> {
    await this.record(ctx, {
      action: 'mentorship.audit.read',
      tenantId: ctx.tenantId,
      subjectType: 'audit',
      subjectId: targetId ?? ctx.tenantId ?? 'default',
      targetType,
      targetId,
      outcome: 'success',
    });
  }

  computeIntegrityHash(entry: Record<string, unknown>): string {
    const rest = Object.fromEntries(
      Object.entries(entry).filter(([key]) => key !== 'integrityHash'),
    );
    const secret =
      this.configService?.get<string>('audit.hmacSecret') ??
      this.configService?.get<string>('jwtSecret') ??
      'chainverse-mentorship-audit-development-secret';
    return crypto
      .createHmac('sha256', secret)
      .update(canonicalize(rest))
      .digest('hex');
  }

  verify(entry: Partial<MentorshipAuditEvent>): boolean {
    if (!entry?.integrityHash) return false;
    const plain =
      typeof (entry as { toObject?: () => MentorshipAuditEvent }).toObject === 'function'
        ? (entry as { toObject: () => MentorshipAuditEvent }).toObject()
        : entry;
    const expected = this.computeIntegrityHash({
      action: plain.action,
      actorId: plain.actorId,
      actorRole: plain.actorRole,
      tenantId: plain.tenantId,
      programId: plain.programId,
      subjectType: plain.subjectType,
      subjectId: plain.subjectId,
      targetType: plain.targetType,
      targetId: plain.targetId,
      outcome: plain.outcome,
      requestId: plain.requestId,
      correlationId: plain.correlationId,
      timestamp: plain.timestamp,
      dedupeKey: plain.dedupeKey,
      metadata: plain.metadata,
      previousHash: plain.previousHash,
    });
    const stored = Buffer.from(entry.integrityHash);
    const candidate = Buffer.from(expected);
    return (
      stored.length === candidate.length &&
      crypto.timingSafeEqual(candidate, stored)
    );
  }
}
