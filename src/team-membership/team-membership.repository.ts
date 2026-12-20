import { Injectable } from '@nestjs/common';

export type MembershipRole = 'owner' | 'admin' | 'member' | 'reviewer' | 'viewer';

export type MembershipStatus = 'active' | 'scheduled' | 'ended' | 'removed' | 'substituted';

export type MembershipChangeType =
  | 'join'
  | 'leave'
  | 'removal'
  | 'role_change'
  | 'substitution'
  | 'effective_date_change';

export interface TeamMembership {
  id: string;
  tenantId: string;
  projectId: string;
  teamId: string;
  userId: string;
  role: MembershipRole;
  status: MembershipStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
  substitutedForUserId: string | null;
  metadata: Record<string, unknown>;
}

export interface MembershipHistoryEntry {
  id: string;
  tenantId: string;
  membershipId: string;
  projectId: string;
  teamId: string;
  userId: string;
  changeType: MembershipChangeType;
  previousRole: MembershipRole | null;
  newRole: MembershipRole | null;
  previousStatus: MembershipStatus | null;
  newStatus: MembershipStatus | null;
  previousEffectiveFrom: string | null;
  newEffectiveFrom: string | null;
  previousEffectiveTo: string | null;
  newEffectiveTo: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  actorId: string;
  reason: string | null;
  createdAt: string;
}

export interface IdempotencyReceipt {
  tenantId: string;
  key: string;
  scope: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
  createdAt: string;
  expiresAt: string;
}

export interface MembershipAuditEntry {
  id: string;
  tenantId: string;
  projectId: string;
  teamId: string;
  membershipId: string | null;
  userId: string | null;
  action: string;
  actorId: string;
  outcome: 'success' | 'failure';
  reasonCode: string | null;
  createdAt: string;
  metadata: Record<string, unknown>;
}

export interface MembershipTransitionKey {
  tenantId: string;
  projectId: string;
  teamId: string;
  userId: string;
  effectiveFrom: string;
}

export class DuplicateMembershipTransitionError extends Error {
  readonly code = 'MEMBERSHIP_TRANSITION_DUPLICATE';
  constructor(key: MembershipTransitionKey) {
    super(
      `Duplicate membership transition for tenant=${key.tenantId} project=${key.projectId} team=${key.teamId} user=${key.userId} effectiveFrom=${key.effectiveFrom}`,
    );
    this.name = 'DuplicateMembershipTransitionError';
  }
}

export class MembershipVersionConflictError extends Error {
  readonly code = 'MEMBERSHIP_VERSION_CONFLICT';
  constructor(membershipId: string, expectedVersion: number, actualVersion: number) {
    super(
      `Membership ${membershipId} version conflict: expected ${expectedVersion}, actual ${actualVersion}`,
    );
    this.name = 'MembershipVersionConflictError';
  }
}

export class MembershipNotFoundError extends Error {
  readonly code = 'MEMBERSHIP_NOT_FOUND';
  constructor(membershipId: string) {
    super(`Membership ${membershipId} not found`);
    this.name = 'MembershipNotFoundError';
  }
}

export class TenantBoundaryError extends Error {
  readonly code = 'TENANT_BOUNDARY_VIOLATION';
  constructor(tenantId: string) {
    super(`Access to tenant ${tenantId} is not permitted`);
    this.name = 'TenantBoundaryError';
  }
}

interface TenantStore {
  memberships: Map<string, TeamMembership>;
  history: Map<string, MembershipHistoryEntry[]>;
  idempotency: Map<string, IdempotencyReceipt>;
  audit: MembershipAuditEntry[];
  transitionKeys: Set<string>;
  locks: Map<string, Promise<void>>;
}

function transitionKeyString(key: MembershipTransitionKey): string {
  return [key.tenantId, key.projectId, key.teamId, key.userId, key.effectiveFrom].join('|');
}

@Injectable()
export class TeamMembershipRepository {
  private readonly tenants = new Map<string, TenantStore>();

  private getStore(tenantId: string): TenantStore {
    let store = this.tenants.get(tenantId);
    if (!store) {
      store = {
        memberships: new Map(),
        history: new Map(),
        idempotency: new Map(),
        audit: [],
        transitionKeys: new Set(),
        locks: new Map(),
      };
      this.tenants.set(tenantId, store);
    }
    return store;
  }

  /**
   * Serializes mutations for a given tenant + resource scope.
   * Concurrent callers await the previous lock before running.
   */
  async withTenantLock<T>(
    tenantId: string,
    scope: string,
    fn: () => Promise<T> | T,
  ): Promise<T> {
    const store = this.getStore(tenantId);
    const lockKey = `${tenantId}:${scope}`;
    const previous = store.locks.get(lockKey) ?? Promise.resolve();

    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.locks.set(
      lockKey,
      previous.then(() => current),
    );

    await previous;
    try {
      return await fn();
    } finally {
      release();
      const chained = store.locks.get(lockKey);
      if (chained) {
        // Clean up once the chain settles and no one else is waiting.
        void chained.finally(() => {
          if (store.locks.get(lockKey) === chained) {
            store.locks.delete(lockKey);
          }
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Membership CRUD
  // ---------------------------------------------------------------------------

  findById(tenantId: string, membershipId: string): TeamMembership | undefined {
    return this.getStore(tenantId).memberships.get(membershipId);
  }

  requireById(tenantId: string, membershipId: string): TeamMembership {
    const membership = this.findById(tenantId, membershipId);
    if (!membership) {
      throw new MembershipNotFoundError(membershipId);
    }
    return membership;
  }

  listByTenant(tenantId: string): TeamMembership[] {
    return Array.from(this.getStore(tenantId).memberships.values());
  }

  listByProject(tenantId: string, projectId: string): TeamMembership[] {
    return this.listByTenant(tenantId).filter((m) => m.projectId === projectId);
  }

  listByTeam(tenantId: string, projectId: string, teamId: string): TeamMembership[] {
    return this.listByTenant(tenantId).filter(
      (m) => m.projectId === projectId && m.teamId === teamId,
    );
  }

  listByUser(tenantId: string, userId: string): TeamMembership[] {
    return this.listByTenant(tenantId).filter((m) => m.userId === userId);
  }

  /**
   * Inserts a membership, enforcing the unique transition constraint on
   * (tenantId, projectId, teamId, userId, effectiveFrom).
   */
  insert(membership: TeamMembership): TeamMembership {
    const store = this.getStore(membership.tenantId);
    const key = transitionKeyString({
      tenantId: membership.tenantId,
      projectId: membership.projectId,
      teamId: membership.teamId,
      userId: membership.userId,
      effectiveFrom: membership.effectiveFrom,
    });

    if (store.transitionKeys.has(key)) {
      throw new DuplicateMembershipTransitionError({
        tenantId: membership.tenantId,
        projectId: membership.projectId,
        teamId: membership.teamId,
        userId: membership.userId,
        effectiveFrom: membership.effectiveFrom,
      });
    }

    store.transitionKeys.add(key);
    store.memberships.set(membership.id, { ...membership });
    return { ...membership };
  }

  /**
   * Updates a membership with optimistic concurrency control.
   * The caller must supply the version they read; a mismatch throws.
   */
  updateWithVersion(
    tenantId: string,
    membershipId: string,
    expectedVersion: number,
    patch: Partial<TeamMembership>,
  ): TeamMembership {
    const store = this.getStore(tenantId);
    const existing = store.memberships.get(membershipId);
    if (!existing) {
      throw new MembershipNotFoundError(membershipId);
    }
    if (existing.version !== expectedVersion) {
      throw new MembershipVersionConflictError(
        membershipId,
        expectedVersion,
        existing.version,
      );
    }

    const nextEffectiveFrom = patch.effectiveFrom ?? existing.effectiveFrom;
    const nextProjectId = patch.projectId ?? existing.projectId;
    const nextTeamId = patch.teamId ?? existing.teamId;
    const nextUserId = patch.userId ?? existing.userId;

    const oldKey = transitionKeyString({
      tenantId,
      projectId: existing.projectId,
      teamId: existing.teamId,
      userId: existing.userId,
      effectiveFrom: existing.effectiveFrom,
    });
    const newKey = transitionKeyString({
      tenantId,
      projectId: nextProjectId,
      teamId: nextTeamId,
      userId: nextUserId,
      effectiveFrom: nextEffectiveFrom,
    });

    if (newKey !== oldKey) {
      if (store.transitionKeys.has(newKey)) {
        throw new DuplicateMembershipTransitionError({
          tenantId,
          projectId: nextProjectId,
          teamId: nextTeamId,
          userId: nextUserId,
          effectiveFrom: nextEffectiveFrom,
        });
      }
      store.transitionKeys.delete(oldKey);
      store.transitionKeys.add(newKey);
    }

    const updated: TeamMembership = {
      ...existing,
      ...patch,
      id: existing.id,
      tenantId: existing.tenantId,
      version: existing.version + 1,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    };

    store.memberships.set(membershipId, updated);
    return { ...updated };
  }

  delete(tenantId: string, membershipId: string): boolean {
    const store = this.getStore(tenantId);
    const existing = store.memberships.get(membershipId);
    if (!existing) {
      return false;
    }
    store.transitionKeys.delete(
      transitionKeyString({
        tenantId,
        projectId: existing.projectId,
        teamId: existing.teamId,
        userId: existing.userId,
        effectiveFrom: existing.effectiveFrom,
      }),
    );
    store.memberships.delete(membershipId);
    return true;
  }

  // ---------------------------------------------------------------------------
  // History / effective-dated transitions
  // ---------------------------------------------------------------------------

  appendHistory(entry: MembershipHistoryEntry): MembershipHistoryEntry {
    const store = this.getStore(entry.tenantId);
    const list = store.history.get(entry.membershipId) ?? [];
    list.push({ ...entry });
    store.history.set(entry.membershipId, list);
    return { ...entry };
  }

  listHistory(tenantId: string, membershipId: string): MembershipHistoryEntry[] {
    const list = this.getStore(tenantId).history.get(membershipId) ?? [];
    return list.map((e) => ({ ...e }));
  }

  listHistoryForUser(
    tenantId: string,
    projectId: string,
    teamId: string,
    userId: string,
  ): MembershipHistoryEntry[] {
    const store = this.getStore(tenantId);
    const results: MembershipHistoryEntry[] = [];
    for (const list of store.history.values()) {
      for (const entry of list) {
        if (
          entry.projectId === projectId &&
          entry.teamId === teamId &&
          entry.userId === userId
        ) {
          results.push({ ...entry });
        }
      }
    }
    return results.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  }

  // ---------------------------------------------------------------------------
  // Idempotency receipts
  // ---------------------------------------------------------------------------

  getIdempotencyReceipt(
    tenantId: string,
    scope: string,
    key: string,
  ): IdempotencyReceipt | undefined {
    const store = this.getStore(tenantId);
    const composite = `${scope}:${key}`;
    const receipt = store.idempotency.get(composite);
    if (!receipt) {
      return undefined;
    }
    if (new Date(receipt.expiresAt).getTime() <= Date.now()) {
      store.idempotency.delete(composite);
      return undefined;
    }
    return { ...receipt };
  }

  saveIdempotencyReceipt(receipt: IdempotencyReceipt): IdempotencyReceipt {
    const store = this.getStore(receipt.tenantId);
    const composite = `${receipt.scope}:${receipt.key}`;
    store.idempotency.set(composite, { ...receipt });
    return { ...receipt };
  }

  deleteIdempotencyReceipt(tenantId: string, scope: string, key: string): boolean {
    const store = this.getStore(tenantId);
    return store.idempotency.delete(`${scope}:${key}`);
  }

  // ---------------------------------------------------------------------------
  // Audit entries (no private payloads)
  // ---------------------------------------------------------------------------

  appendAudit(entry: MembershipAuditEntry): MembershipAuditEntry {
    const store = this.getStore(entry.tenantId);
    store.audit.push({ ...entry });
    return { ...entry };
  }

  listAudit(tenantId: string): MembershipAuditEntry[] {
    return this.getStore(tenantId).audit.map((e) => ({ ...e }));
  }

  listAuditForMembership(tenantId: string, membershipId: string): MembershipAuditEntry[] {
    return this.getStore(tenantId)
      .audit.filter((e) => e.membershipId === membershipId)
      .map((e) => ({ ...e }));
  }

  // ---------------------------------------------------------------------------
  // Lookup helpers
  // ---------------------------------------------------------------------------

  /**
   * Returns memberships that are active at the given instant (defaults to now).
   * A membership is active when status is 'active' and the effective window
   * contains the instant.
   */
  findActiveMembers(
    tenantId: string,
    projectId: string,
    teamId: string,
    at: Date = new Date(),
  ): TeamMembership[] {
    const instant = at.toISOString();
    return this.listByTeam(tenantId, projectId, teamId).filter((m) => {
      if (m.status !== 'active') {
        return false;
      }
      if (m.effectiveFrom > instant) {
        return false;
      }
      if (m.effectiveTo !== null && m.effectiveTo <= instant) {
        return false;
      }
      return true;
    });
  }

  findActiveMembershipForUser(
    tenantId: string,
    projectId: string,
    teamId: string,
    userId: string,
    at: Date = new Date(),
  ): TeamMembership | undefined {
    return this.findActiveMembers(tenantId, projectId, teamId, at).find(
      (m) => m.userId === userId,
    );
  }

  /**
   * Returns the current owner(s) of a team. Ownership is protected: callers
   * must verify at least one owner remains before removal or role change.
   */
  findOwners(
    tenantId: string,
    projectId: string,
    teamId: string,
    at: Date = new Date(),
  ): TeamMembership[] {
    return this.findActiveMembers(tenantId, projectId, teamId, at).filter(
      (m) => m.role === 'owner',
    );
  }

  hasActiveOwner(
    tenantId: string,
    projectId: string,
    teamId: string,
    at: Date = new Date(),
  ): boolean {
    return this.findOwners(tenantId, projectId, teamId, at).length > 0;
  }

  countActiveOwners(
    tenantId: string,
    projectId: string,
    teamId: string,
    at: Date = new Date(),
  ): number {
    return this.findOwners(tenantId, projectId, teamId, at).length;
  }

  findActiveMembersByRole(
    tenantId: string,
    projectId: string,
    teamId: string,
    role: MembershipRole,
    at: Date = new Date(),
  ): TeamMembership[] {
    return this.findActiveMembers(tenantId, projectId, teamId, at).filter(
      (m) => m.role === role,
    );
  }

  isUserActiveMember(
    tenantId: string,
    projectId: string,
    teamId: string,
    userId: string,
    at: Date = new Date(),
  ): boolean {
    return (
      this.findActiveMembershipForUser(tenantId, projectId, teamId, userId, at) !==
      undefined
    );
  }

  /**
   * Returns memberships scheduled to become active in the future, used by
   * background processing to promote scheduled transitions.
   */
  findScheduledMemberships(
    tenantId: string,
    projectId: string,
    teamId: string,
    at: Date = new Date(),
  ): TeamMembership[] {
    const instant = at.toISOString();
    return this.listByTeam(tenantId, projectId, teamId).filter(
      (m) => m.status === 'scheduled' && m.effectiveFrom <= instant,
    );
  }

  /**
   * Returns memberships whose effective window has ended but whose status has
   * not yet been transitioned, used by background processing.
   */
  findExpiredMemberships(
    tenantId: string,
    projectId: string,
    teamId: string,
    at: Date = new Date(),
  ): TeamMembership[] {
    const instant = at.toISOString();
    return this.listByTeam(tenantId, projectId, teamId).filter(
      (m) =>
        m.status === 'active' &&
        m.effectiveTo !== null &&
        m.effectiveTo <= instant,
    );
  }

  /**
   * Returns all memberships for a user across a tenant, used for review-history
   * protection checks (e.g. preventing removal of a reviewer with open reviews).
   */
  findMembershipsForUserInProject(
    tenantId: string,
    projectId: string,
    userId: string,
  ): TeamMembership[] {
    return this.listByProject(tenantId, projectId).filter(
      (m) => m.userId === userId,
    );
  }

  // ---------------------------------------------------------------------------
  // Test / maintenance helpers
  // ---------------------------------------------------------------------------

  clearTenant(tenantId: string): void {
    this.tenants.delete(tenantId);
  }

  clearAll(): void {
    this.tenants.clear();
  }
}