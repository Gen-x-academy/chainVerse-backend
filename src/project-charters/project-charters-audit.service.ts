import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';

export type ProjectCharterAuditAction =
  | 'charter.created'
  | 'charter.updated'
  | 'charter.submitted'
  | 'charter.approved'
  | 'charter.rejected'
  | 'charter.archived'
  | 'charter.term_version.accepted'
  | 'charter.access.denied'
  | 'charter.transition.rejected';

export type ProjectCharterAuditOutcome = 'success' | 'failure' | 'denied';

export interface ProjectCharterAuditEntry {
  action: ProjectCharterAuditAction;
  tenantId: string;
  actorId: string;
  actorRoles: string[];
  resourceType: 'project_charter';
  resourceId: string;
  outcome: ProjectCharterAuditOutcome;
  fingerprint: string;
  requestHash: string;
  timestamp: string;
}

export interface RecordProjectCharterAuditInput {
  action: ProjectCharterAuditAction;
  tenantId: string;
  actorId: string;
  actorRoles: readonly string[];
  resourceId: string;
  outcome: ProjectCharterAuditOutcome;
  fingerprint: string;
  requestHash: string;
  timestamp?: Date;
}

export interface ProjectCharterAuditSnapshotQuery {
  tenantId: string;
  resourceId?: string;
  action?: ProjectCharterAuditAction;
  actorId?: string;
  from?: Date;
  to?: Date;
  limit?: number;
}

const MAX_SNAPSHOT_LIMIT = 500;
const DEFAULT_SNAPSHOT_LIMIT = 100;

/**
 * Metadata-only audit trail for project charters.
 *
 * Entries intentionally exclude charter payloads (scope, outcomes, roles,
 * governance, communication, timeline, funding, IP, data, publication,
 * conduct, accepted term versions) so that private proposal, research,
 * identity, safety and financial content never reaches logs or ledgers.
 */
@Injectable()
export class ProjectChartersAuditService {
  private readonly logger = new Logger(ProjectChartersAuditService.name);

  private readonly entriesByTenant = new Map<string, ProjectCharterAuditEntry[]>();

  record(input: RecordProjectCharterAuditInput): ProjectCharterAuditEntry {
    const tenantId = this.requireNonEmpty(input.tenantId, 'tenantId');
    const actorId = this.requireNonEmpty(input.actorId, 'actorId');
    const resourceId = this.requireNonEmpty(input.resourceId, 'resourceId');
    const fingerprint = this.requireNonEmpty(input.fingerprint, 'fingerprint');
    const requestHash = this.requireNonEmpty(input.requestHash, 'requestHash');

    const entry: ProjectCharterAuditEntry = {
      action: input.action,
      tenantId,
      actorId,
      actorRoles: this.normalizeRoles(input.actorRoles),
      resourceType: 'project_charter',
      resourceId,
      outcome: input.outcome,
      fingerprint,
      requestHash,
      timestamp: (input.timestamp ?? new Date()).toISOString(),
    };

    const bucket = this.entriesByTenant.get(tenantId) ?? [];
    bucket.push(entry);
    this.entriesByTenant.set(tenantId, bucket);

    this.logger.debug(
      `audit action=${entry.action} tenant=${entry.tenantId} resource=${entry.resourceId} outcome=${entry.outcome}`,
    );

    return { ...entry, actorRoles: [...entry.actorRoles] };
  }

  /**
   * Tenant-scoped snapshot access. Callers must supply the tenantId resolved
   * from the authenticated context; entries from other tenants are never
   * returned.
   */
  snapshot(query: ProjectCharterAuditSnapshotQuery): ProjectCharterAuditEntry[] {
    const tenantId = this.requireNonEmpty(query.tenantId, 'tenantId');
    const bucket = this.entriesByTenant.get(tenantId) ?? [];

    const fromMs = query.from ? query.from.getTime() : undefined;
    const toMs = query.to ? query.to.getTime() : undefined;

    const filtered = bucket.filter((entry) => {
      if (query.resourceId && entry.resourceId !== query.resourceId) {
        return false;
      }
      if (query.action && entry.action !== query.action) {
        return false;
      }
      if (query.actorId && entry.actorId !== query.actorId) {
        return false;
      }
      const ts = Date.parse(entry.timestamp);
      if (fromMs !== undefined && ts < fromMs) {
        return false;
      }
      if (toMs !== undefined && ts > toMs) {
        return false;
      }
      return true;
    });

    const limit = this.normalizeLimit(query.limit);
    return filtered.slice(-limit).map((entry) => ({
      ...entry,
      actorRoles: [...entry.actorRoles],
    }));
  }

  /**
   * Counts entries for a tenant without exposing payloads. Useful for
   * observability and health checks.
   */
  count(tenantId: string): number {
    const normalized = this.requireNonEmpty(tenantId, 'tenantId');
    return this.entriesByTenant.get(normalized)?.length ?? 0;
  }

  /**
   * Deterministic fingerprint for a charter state. Only opaque identifiers and
   * version markers should be passed in; never pass private charter content.
   */
  static fingerprintOf(parts: readonly string[]): string {
    const hash = createHash('sha256');
    for (const part of parts) {
      hash.update(part);
      hash.update('\u0000');
    }
    return hash.digest('hex');
  }

  /**
   * Deterministic hash of a request envelope (method, path, actor, resource,
   * idempotency key). Never include private charter payloads.
   */
  static requestHashOf(parts: readonly string[]): string {
    return ProjectChartersAuditService.fingerprintOf(parts);
  }

  private normalizeRoles(roles: readonly string[]): string[] {
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const role of roles ?? []) {
      if (typeof role !== 'string') {
        continue;
      }
      const trimmed = role.trim();
      if (!trimmed || seen.has(trimmed)) {
        continue;
      }
      seen.add(trimmed);
      normalized.push(trimmed);
    }
    return normalized.sort();
  }

  private normalizeLimit(limit?: number): number {
    if (limit === undefined || !Number.isFinite(limit)) {
      return DEFAULT_SNAPSHOT_LIMIT;
    }
    const floored = Math.floor(limit);
    if (floored <= 0) {
      return DEFAULT_SNAPSHOT_LIMIT;
    }
    return Math.min(floored, MAX_SNAPSHOT_LIMIT);
  }

  private requireNonEmpty(value: string, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`ProjectCharterAudit: ${field} is required`);
    }
    return value.trim();
  }
}