import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';

/**
 * Metadata-only audit entry for team membership changes.
 *
 * Privacy boundary: audit records MUST NOT contain private payloads such as
 * emails, wallet addresses, names, funding amounts, review comments, or any
 * other sensitive content. Only identifiers, roles, outcomes and a hash of the
 * request body are persisted so that entries remain correlatable without
 * leaking private data.
 */
export interface TeamMembershipAuditEntry {
  id: string;
  action: TeamMembershipAuditAction;
  tenantId: string;
  actorId: string;
  actorRoles: string[];
  resourceType: TeamMembershipAuditResourceType;
  resourceId: string;
  outcome: TeamMembershipAuditOutcome;
  requestHash: string;
  timestamp: string;
}

export type TeamMembershipAuditAction =
  | 'membership.join'
  | 'membership.leave'
  | 'membership.remove'
  | 'membership.role_change'
  | 'membership.substitute'
  | 'membership.effective_date_change'
  | 'membership.ownership_transfer'
  | 'membership.read';

export type TeamMembershipAuditResourceType =
  | 'team_membership'
  | 'team'
  | 'team_role'
  | 'team_ownership';

export type TeamMembershipAuditOutcome =
  | 'success'
  | 'denied'
  | 'invalid'
  | 'conflict'
  | 'stale'
  | 'error';

export interface RecordTeamMembershipAuditInput {
  action: TeamMembershipAuditAction;
  tenantId: string;
  actorId: string;
  actorRoles?: string[];
  resourceType: TeamMembershipAuditResourceType;
  resourceId: string;
  outcome: TeamMembershipAuditOutcome;
  /**
   * Raw request payload used only to derive a stable hash. It is never stored.
   */
  requestPayload?: unknown;
  /**
   * Optional pre-computed request hash. When provided it takes precedence over
   * hashing `requestPayload`.
   */
  requestHash?: string;
}

export interface ListTeamMembershipAuditQuery {
  tenantId?: string;
  actorId?: string;
  resourceType?: TeamMembershipAuditResourceType;
  resourceId?: string;
  action?: TeamMembershipAuditAction;
  outcome?: TeamMembershipAuditOutcome;
  from?: string | Date;
  to?: string | Date;
  limit?: number;
  offset?: number;
}

const MAX_ENTRIES = 10_000;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1_000;

/**
 * In-memory, metadata-only audit sink for team membership changes.
 *
 * The service is intentionally dependency-free so it can be used by domain
 * services and tests without a database. Entries are bounded to avoid
 * unbounded memory growth; production deployments should forward entries to
 * the durable audit pipeline via the observability integration.
 */
@Injectable()
export class TeamMembershipAuditService {
  private readonly logger = new Logger(TeamMembershipAuditService.name);
  private readonly entries: TeamMembershipAuditEntry[] = [];

  /**
   * Records a metadata-only audit entry and returns the stored entry.
   *
   * The raw `requestPayload` is hashed and discarded; it is never persisted or
   * logged.
   */
  record(input: RecordTeamMembershipAuditInput): TeamMembershipAuditEntry {
    const entry: TeamMembershipAuditEntry = {
      id: randomUUID(),
      action: input.action,
      tenantId: input.tenantId,
      actorId: input.actorId,
      actorRoles: this.normalizeRoles(input.actorRoles),
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      outcome: input.outcome,
      requestHash: input.requestHash ?? this.hashPayload(input.requestPayload),
      timestamp: new Date().toISOString(),
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }

    // Log only metadata; never log the payload.
    this.logger.log(
      JSON.stringify({
        auditId: entry.id,
        action: entry.action,
        tenantId: entry.tenantId,
        actorId: entry.actorId,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        outcome: entry.outcome,
        requestHash: entry.requestHash,
        timestamp: entry.timestamp,
      }),
    );

    return { ...entry, actorRoles: [...entry.actorRoles] };
  }

  /**
   * Convenience helper for recording a successful membership change.
   */
  recordSuccess(
    input: Omit<RecordTeamMembershipAuditInput, 'outcome'>,
  ): TeamMembershipAuditEntry {
    return this.record({ ...input, outcome: 'success' });
  }

  /**
   * Convenience helper for recording a rejected membership change.
   */
  recordFailure(
    input: Omit<RecordTeamMembershipAuditInput, 'outcome'>,
    outcome: Exclude<TeamMembershipAuditOutcome, 'success'>,
  ): TeamMembershipAuditEntry {
    return this.record({ ...input, outcome });
  }

  /**
   * Returns a snapshot of all stored audit entries (defensive copies).
   */
  snapshot(): TeamMembershipAuditEntry[] {
    return this.entries.map((entry) => ({
      ...entry,
      actorRoles: [...entry.actorRoles],
    }));
  }

  /**
   * Lists audit entries matching the supplied filters, ordered by insertion
   * order (oldest first). Supports pagination via `limit` and `offset`.
   */
  list(query: ListTeamMembershipAuditQuery = {}): TeamMembershipAuditEntry[] {
    const from = query.from ? new Date(query.from).getTime() : undefined;
    const to = query.to ? new Date(query.to).getTime() : undefined;

    const filtered = this.entries.filter((entry) => {
      if (query.tenantId && entry.tenantId !== query.tenantId) return false;
      if (query.actorId && entry.actorId !== query.actorId) return false;
      if (query.resourceType && entry.resourceType !== query.resourceType) {
        return false;
      }
      if (query.resourceId && entry.resourceId !== query.resourceId) {
        return false;
      }
      if (query.action && entry.action !== query.action) return false;
      if (query.outcome && entry.outcome !== query.outcome) return false;

      const ts = new Date(entry.timestamp).getTime();
      if (from !== undefined && ts < from) return false;
      if (to !== undefined && ts > to) return false;

      return true;
    });

    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, query.limit ?? DEFAULT_LIMIT),
    );

    return filtered.slice(offset, offset + limit).map((entry) => ({
      ...entry,
      actorRoles: [...entry.actorRoles],
    }));
  }

  /**
   * Returns the number of stored entries matching the supplied filters.
   */
  count(query: ListTeamMembershipAuditQuery = {}): number {
    return this.list({ ...query, limit: MAX_LIMIT, offset: 0 }).length;
  }

  /**
   * Clears all stored entries. Intended for tests only.
   */
  reset(): void {
    this.entries.length = 0;
  }

  /**
   * Derives a stable SHA-256 hash for a request payload. The payload is
   * serialized with sorted keys so equivalent payloads hash identically.
   */
  hashPayload(payload: unknown): string {
    if (payload === undefined || payload === null) {
      return this.sha256('null');
    }

    let serialized: string;
    try {
      serialized = JSON.stringify(this.sortKeys(payload));
    } catch {
      serialized = String(payload);
    }

    return this.sha256(serialized);
  }

  private sha256(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
  }

  private normalizeRoles(roles?: string[]): string[] {
    if (!roles || roles.length === 0) return [];
    return Array.from(new Set(roles.filter((role) => typeof role === 'string')))
      .sort();
  }

  private sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.sortKeys(item));
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(record).sort()) {
        sorted[key] = this.sortKeys(record[key]);
      }
      return sorted;
    }
    return value;
  }
}