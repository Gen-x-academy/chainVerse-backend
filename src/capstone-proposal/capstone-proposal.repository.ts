import { Injectable } from '@nestjs/common';

/**
 * Capstone proposal repository (tenant-keyed, in-memory).
 *
 * All data is bucketed by `tenantId` so that cross-tenant lookups structurally
 * return `undefined` — there is no code path that can read another tenant's
 * records. Writes are guarded by a per-tenant lock helper so that
 * check-then-write sequences (e.g. "single active submission", workload
 * reservations) are transactional within a tenant.
 *
 * NOTE: This is the persistence boundary for CAPSTONE-038 (atomic submission),
 * CAPSTONE-039 (withdrawal/resubmission), CAPSTONE-040 (history/timeline) and
 * CAPSTONE-046 (workload limits). Private proposal content must never be
 * written to logs or public ledgers; timeline events carry only references and
 * non-sensitive metadata.
 */

export type ProposalStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'revision_requested'
  | 'accepted'
  | 'rejected'
  | 'withdrawn';

export type TimelineEventType =
  | 'created'
  | 'updated'
  | 'submitted'
  | 'withdrawn'
  | 'resubmitted'
  | 'assigned'
  | 'decision_recorded'
  | 'revision_requested'
  | 'deadline_changed'
  | 'status_changed';

export type WorkloadReservationStatus = 'pending' | 'active' | 'released' | 'expired';

export interface ProposalRecord {
  id: string;
  tenantId: string;
  ownerId: string;
  title: string;
  status: ProposalStatus;
  /** Monotonic version of the proposal record, bumped on every write. */
  version: number;
  /** Id of the immutable submission snapshot that is currently authoritative. */
  currentSubmissionId?: string;
  /** Set when this proposal is a resubmission of a withdrawn proposal. */
  resubmissionOf?: string;
  /** Set when this proposal has been superseded by a linked resubmission. */
  supersededBy?: string;
  /** Frozen form version accepted at submission time. */
  formVersion?: string;
  /** Frozen call version accepted at submission time. */
  callVersion?: string;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  withdrawnAt?: string;
}

/**
 * Immutable snapshot of a proposal at the moment it was submitted. Never
 * mutated after creation; a resubmission creates a new snapshot and never
 * copies stale consent or decisions from the previous one.
 */
export interface SubmissionSnapshot {
  id: string;
  tenantId: string;
  proposalId: string;
  ownerId: string;
  formVersion: string;
  callVersion: string;
  /** Opaque reference to the frozen payload; payload itself is not logged. */
  payloadRef: string;
  /** Hash of the frozen payload for integrity checks. */
  payloadHash: string;
  /** Consent/decision references captured at submission time (never copied). */
  consentRefs: string[];
  submittedAt: string;
  /** Idempotency key that produced this snapshot, if any. */
  idempotencyKey?: string;
}

export interface WithdrawalRecord {
  id: string;
  tenantId: string;
  proposalId: string;
  reasonCode: string;
  withdrawnBy: string;
  withdrawnAt: string;
  /** Id of the resubmission linked to this withdrawal, once created. */
  resubmissionId?: string;
}

export interface TimelineEvent {
  id: string;
  tenantId: string;
  proposalId: string;
  /** Monotonic per-proposal sequence number, starting at 1. */
  sequence: number;
  type: TimelineEventType;
  /** Actor reference (user id or system actor). Never a private payload. */
  actorId: string;
  /** Non-sensitive metadata only (ids, codes, versions, timestamps). */
  metadata: Record<string, string | number | boolean | null>;
  occurredAt: string;
}

export interface IdempotencyRecord {
  tenantId: string;
  key: string;
  /** Operation the key was recorded for (e.g. "submit", "withdraw"). */
  operation: string;
  /** Stable fingerprint of the request so replays with different bodies fail. */
  requestHash: string;
  /** Result reference produced by the first execution. */
  resultRef: string;
  createdAt: string;
}

export interface WorkloadReservation {
  id: string;
  tenantId: string;
  /** Participant the reservation counts against. */
  participantId: string;
  proposalId: string;
  status: WorkloadReservationStatus;
  /** Weekly time commitment reserved by this proposal, in minutes. */
  weeklyMinutes: number;
  /** Academic period the reservation applies to (e.g. "2026-FALL"). */
  academicPeriod: string;
  /** Team size contribution of this reservation. */
  teamSize: number;
  /** Supervision capacity consumed (1 for a supervisor slot, 0 otherwise). */
  supervisionSlots: number;
  createdAt: string;
  expiresAt?: string;
  releasedAt?: string;
}

export interface WorkloadAggregate {
  activeProposals: number;
  pendingProposals: number;
  weeklyMinutes: number;
  teamSize: number;
  supervisionSlots: number;
}

interface TenantBucket {
  proposals: Map<string, ProposalRecord>;
  submissions: Map<string, SubmissionSnapshot>;
  withdrawals: Map<string, WithdrawalRecord>;
  timeline: Map<string, TimelineEvent[]>;
  idempotency: Map<string, IdempotencyRecord>;
  reservations: Map<string, WorkloadReservation>;
  /** proposalId -> submissionId for the active submission, if any. */
  activeSubmissionByProposal: Map<string, string>;
  /** ownerId -> proposalId for the single active submission per owner. */
  activeProposalByOwner: Map<string, string>;
  /** proposalId -> withdrawalId for withdrawn proposals. */
  withdrawalByProposal: Map<string, string>;
  /** withdrawn proposalId -> resubmission proposalId. */
  resubmissionByProposal: Map<string, string>;
  /** Monotonic sequence counter per proposal for timeline events. */
  timelineSequence: Map<string, number>;
  /** Per-tenant lock tail promise for serializing check-then-write sequences. */
  lockTail: Promise<void>;
}

function createBucket(): TenantBucket {
  return {
    proposals: new Map(),
    submissions: new Map(),
    withdrawals: new Map(),
    timeline: new Map(),
    idempotency: new Map(),
    reservations: new Map(),
    activeSubmissionByProposal: new Map(),
    activeProposalByOwner: new Map(),
    withdrawalByProposal: new Map(),
    resubmissionByProposal: new Map(),
    timelineSequence: new Map(),
    lockTail: Promise.resolve(),
  };
}

/** Statuses that count as an "active" submission for duplicate prevention. */
const ACTIVE_STATUSES: ReadonlySet<ProposalStatus> = new Set<ProposalStatus>([
  'submitted',
  'under_review',
  'revision_requested',
  'accepted',
]);

export function isActiveProposalStatus(status: ProposalStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

@Injectable()
export class CapstoneProposalRepository {
  private readonly buckets = new Map<string, TenantBucket>();

  private bucket(tenantId: string): TenantBucket {
    let existing = this.buckets.get(tenantId);
    if (!existing) {
      existing = createBucket();
      this.buckets.set(tenantId, existing);
    }
    return existing;
  }

  /**
   * Runs `fn` while holding the per-tenant lock. Check-then-write sequences
   * (single active submission, workload reservation, idempotency recording)
   * must run inside this helper so concurrent requests cannot interleave.
   */
  async withTenantLock<T>(tenantId: string, fn: () => Promise<T> | T): Promise<T> {
    const b = this.bucket(tenantId);
    const previous = b.lockTail;
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    b.lockTail = previous.then(() => current);

    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  // ---------------------------------------------------------------------------
  // Proposals
  // ---------------------------------------------------------------------------

  getProposal(tenantId: string, proposalId: string): ProposalRecord | undefined {
    return this.bucket(tenantId).proposals.get(proposalId);
  }

  listProposalsByOwner(tenantId: string, ownerId: string): ProposalRecord[] {
    const b = this.bucket(tenantId);
    const result: ProposalRecord[] = [];
    for (const proposal of b.proposals.values()) {
      if (proposal.ownerId === ownerId) {
        result.push(proposal);
      }
    }
    return result;
  }

  /**
   * Returns the owner's single active proposal, if any. Used to enforce the
   * "one active submission per owner" rule. Must be called inside
   * `withTenantLock` when the result gates a write.
   */
  findActiveProposalByOwner(tenantId: string, ownerId: string): ProposalRecord | undefined {
    const b = this.bucket(tenantId);
    const proposalId = b.activeProposalByOwner.get(ownerId);
    if (!proposalId) {
      return undefined;
    }
    const proposal = b.proposals.get(proposalId);
    if (!proposal || !isActiveProposalStatus(proposal.status)) {
      // Defensive: index drifted from record; repair lazily.
      b.activeProposalByOwner.delete(ownerId);
      return undefined;
    }
    return proposal;
  }

  /**
   * Inserts or replaces a proposal record. Keeps the active-by-owner index in
   * sync so `findActiveProposalByOwner` stays authoritative.
   */
  putProposal(tenantId: string, proposal: ProposalRecord): ProposalRecord {
    const b = this.bucket(tenantId);
    const previous = b.proposals.get(proposal.id);

    if (previous && previous.ownerId !== proposal.ownerId) {
      if (b.activeProposalByOwner.get(previous.ownerId) === previous.id) {
        b.activeProposalByOwner.delete(previous.ownerId);
      }
    }

    const stored: ProposalRecord = {
      ...proposal,
      tenantId,
      version: previous ? previous.version + 1 : proposal.version || 1,
    };
    b.proposals.set(stored.id, stored);

    if (isActiveProposalStatus(stored.status)) {
      b.activeProposalByOwner.set(stored.ownerId, stored.id);
    } else if (b.activeProposalByOwner.get(stored.ownerId) === stored.id) {
      b.activeProposalByOwner.delete(stored.ownerId);
    }

    return stored;
  }

  // ---------------------------------------------------------------------------
  // Submission snapshots (immutable)
  // ---------------------------------------------------------------------------

  putSubmissionSnapshot(tenantId: string, snapshot: SubmissionSnapshot): SubmissionSnapshot {
    const b = this.bucket(tenantId);
    const existing = b.submissions.get(snapshot.id);
    if (existing) {
      // Snapshots are immutable: a duplicate id must be byte-identical.
      if (
        existing.payloadHash !== snapshot.payloadHash ||
        existing.proposalId !== snapshot.proposalId ||
        existing.formVersion !== snapshot.formVersion ||
        existing.callVersion !== snapshot.callVersion
      ) {
        throw new Error('Submission snapshot is immutable and cannot be overwritten');
      }
      return existing;
    }
    const stored: SubmissionSnapshot = { ...snapshot, tenantId };
    b.submissions.set(stored.id, stored);
    b.activeSubmissionByProposal.set(stored.proposalId, stored.id);
    return stored;
  }

  getSubmissionSnapshot(tenantId: string, submissionId: string): SubmissionSnapshot | undefined {
    return this.bucket(tenantId).submissions.get(submissionId);
  }

  getActiveSubmissionSnapshot(tenantId: string, proposalId: string): SubmissionSnapshot | undefined {
    const b = this.bucket(tenantId);
    const submissionId = b.activeSubmissionByProposal.get(proposalId);
    return submissionId ? b.submissions.get(submissionId) : undefined;
  }

  listSubmissionSnapshots(tenantId: string, proposalId: string): SubmissionSnapshot[] {
    const b = this.bucket(tenantId);
    const result: SubmissionSnapshot[] = [];
    for (const snapshot of b.submissions.values()) {
      if (snapshot.proposalId === proposalId) {
        result.push(snapshot);
      }
    }
    return result.sort((a, c) => a.submittedAt.localeCompare(c.submittedAt));
  }

  // ---------------------------------------------------------------------------
  // Withdrawals and resubmission links
  // ---------------------------------------------------------------------------

  putWithdrawal(tenantId: string, withdrawal: WithdrawalRecord): WithdrawalRecord {
    const b = this.bucket(tenantId);
    const stored: WithdrawalRecord = { ...withdrawal, tenantId };
    b.withdrawals.set(stored.id, stored);
    b.withdrawalByProposal.set(stored.proposalId, stored.id);
    return stored;
  }

  getWithdrawal(tenantId: string, withdrawalId: string): WithdrawalRecord | undefined {
    return this.bucket(tenantId).withdrawals.get(withdrawalId);
  }

  getWithdrawalByProposal(tenantId: string, proposalId: string): WithdrawalRecord | undefined {
    const b = this.bucket(tenantId);
    const withdrawalId = b.withdrawalByProposal.get(proposalId);
    return withdrawalId ? b.withdrawals.get(withdrawalId) : undefined;
  }

  /**
   * Links a withdrawn proposal to its resubmission. One resubmission per
   * withdrawn proposal; repeated calls with the same target are idempotent.
   */
  linkResubmission(tenantId: string, withdrawnProposalId: string, resubmissionId: string): void {
    const b = this.bucket(tenantId);
    const existing = b.resubmissionByProposal.get(withdrawnProposalId);
    if (existing && existing !== resubmissionId) {
      throw new Error('Withdrawn proposal already has a linked resubmission');
    }
    b.resubmissionByProposal.set(withdrawnProposalId, resubmissionId);

    const withdrawal = this.getWithdrawalByProposal(tenantId, withdrawnProposalId);
    if (withdrawal && !withdrawal.resubmissionId) {
      b.withdrawals.set(withdrawal.id, { ...withdrawal, resubmissionId });
    }

    const withdrawn = b.proposals.get(withdrawnProposalId);
    if (withdrawn && !withdrawn.supersededBy) {
      b.proposals.set(withdrawnProposalId, { ...withdrawn, supersededBy: resubmissionId });
    }
  }

  getResubmissionId(tenantId: string, withdrawnProposalId: string): string | undefined {
    return this.bucket(tenantId).resubmissionByProposal.get(withdrawnProposalId);
  }

  // ---------------------------------------------------------------------------
  // Timeline events (monotonic per-proposal sequence)
  // ---------------------------------------------------------------------------

  /**
   * Appends a timeline event with a monotonic per-proposal sequence number.
   * The sequence is assigned inside the tenant lock so concurrent appends
   * cannot produce duplicate or out-of-order sequence numbers.
   */
  appendTimelineEvent(
    tenantId: string,
    event: Omit<TimelineEvent, 'tenantId' | 'sequence'>,
  ): TimelineEvent {
    const b = this.bucket(tenantId);
    const nextSequence = (b.timelineSequence.get(event.proposalId) ?? 0) + 1;
    b.timelineSequence.set(event.proposalId, nextSequence);

    const stored: TimelineEvent = {
      ...event,
      tenantId,
      sequence: nextSequence,
    };

    const events = b.timeline.get(event.proposalId) ?? [];
    events.push(stored);
    b.timeline.set(event.proposalId, events);
    return stored;
  }

  /**
   * Returns the proposal timeline in stable chronological order: by
   * `occurredAt`, then by monotonic `sequence` as the tie-breaker.
   */
  listTimelineEvents(tenantId: string, proposalId: string): TimelineEvent[] {
    const events = this.bucket(tenantId).timeline.get(proposalId) ?? [];
    return [...events].sort((a, c) => {
      const byTime = a.occurredAt.localeCompare(c.occurredAt);
      return byTime !== 0 ? byTime : a.sequence - c.sequence;
    });
  }

  // ---------------------------------------------------------------------------
  // Idempotency records (replay-safe intent)
  // ---------------------------------------------------------------------------

  getIdempotencyRecord(tenantId: string, key: string): IdempotencyRecord | undefined {
    return this.bucket(tenantId).idempotency.get(key);
  }

  putIdempotencyRecord(tenantId: string, record: IdempotencyRecord): IdempotencyRecord {
    const b = this.bucket(tenantId);
    const existing = b.idempotency.get(record.key);
    if (existing) {
      if (existing.requestHash !== record.requestHash || existing.operation !== record.operation) {
        throw new Error('Idempotency key reused with a different request');
      }
      return existing;
    }
    const stored: IdempotencyRecord = { ...record, tenantId };
    b.idempotency.set(stored.key, stored);
    return stored;
  }

  // ---------------------------------------------------------------------------
  // Workload reservations and aggregation
  // ---------------------------------------------------------------------------

  putReservation(tenantId: string, reservation: WorkloadReservation): WorkloadReservation {
    const b = this.bucket(tenantId);
    const stored: WorkloadReservation = { ...reservation, tenantId };
    b.reservations.set(stored.id, stored);
    return stored;
  }

  getReservation(tenantId: string, reservationId: string): WorkloadReservation | undefined {
    return this.bucket(tenantId).reservations.get(reservationId);
  }

  /**
   * Marks a reservation as released. Idempotent: releasing an already
   * released reservation is a no-op.
   */
  releaseReservation(tenantId: string, reservationId: string, releasedAt: string): WorkloadReservation | undefined {
    const b = this.bucket(tenantId);
    const existing = b.reservations.get(reservationId);
    if (!existing) {
      return undefined;
    }
    if (existing.status === 'released' || existing.status === 'expired') {
      return existing;
    }
    const released: WorkloadReservation = { ...existing, status: 'released', releasedAt };
    b.reservations.set(reservationId, released);
    return released;
  }

  listReservationsByParticipant(tenantId: string, participantId: string): WorkloadReservation[] {
    const b = this.bucket(tenantId);
    const result: WorkloadReservation[] = [];
    for (const reservation of b.reservations.values()) {
      if (reservation.participantId === participantId) {
        result.push(reservation);
      }
    }
    return result;
  }

  listReservationsByProposal(tenantId: string, proposalId: string): WorkloadReservation[] {
    const b = this.bucket(tenantId);
    const result: WorkloadReservation[] = [];
    for (const reservation of b.reservations.values()) {
      if (reservation.proposalId === proposalId) {
        result.push(reservation);
      }
    }
    return result;
  }

  /**
   * Aggregates a participant's workload for a given academic period, counting
   * both active and pending reservations (pending reservations must be
   * included so concurrent submissions cannot exceed limits).
   */
  aggregateWorkload(
    tenantId: string,
    participantId: string,
    academicPeriod: string,
  ): WorkloadAggregate {
    const aggregate: WorkloadAggregate = {
      activeProposals: 0,
      pendingProposals: 0,
      weeklyMinutes: 0,
      teamSize: 0,
      supervisionSlots: 0,
    };

    for (const reservation of this.listReservationsByParticipant(tenantId, participantId)) {
      if (reservation.academicPeriod !== academicPeriod) {
        continue;
      }
      if (reservation.status === 'active') {
        aggregate.activeProposals += 1;
        aggregate.weeklyMinutes += reservation.weeklyMinutes;
        aggregate.teamSize += reservation.teamSize;
        aggregate.supervisionSlots += reservation.supervisionSlots;
      } else if (reservation.status === 'pending') {
        aggregate.pendingProposals += 1;
        aggregate.weeklyMinutes += reservation.weeklyMinutes;
        aggregate.teamSize += reservation.teamSize;
        aggregate.supervisionSlots += reservation.supervisionSlots;
      }
    }

    return aggregate;
  }

  /**
   * Aggregates supervision capacity consumed for a supervisor in a period,
   * including pending reservations.
   */
  aggregateSupervisionLoad(
    tenantId: string,
    supervisorId: string,
    academicPeriod: string,
  ): { activeSlots: number; pendingSlots: number; totalSlots: number } {
    let activeSlots = 0;
    let pendingSlots = 0;

    for (const reservation of this.listReservationsByParticipant(tenantId, supervisorId)) {
      if (reservation.academicPeriod !== academicPeriod) {
        continue;
      }
      if (reservation.status === 'active') {
        activeSlots += reservation.supervisionSlots;
      } else if (reservation.status === 'pending') {
        pendingSlots += reservation.supervisionSlots;
      }
    }

    return { activeSlots, pendingSlots, totalSlots: activeSlots + pendingSlots };
  }

  /**
   * Aggregates team size for a proposal across active and pending
   * reservations, used to enforce team-size limits before accepting members.
   */
  aggregateTeamSize(tenantId: string, proposalId: string): { activeSize: number; pendingSize: number; totalSize: number } {
    let activeSize = 0;
    let pendingSize = 0;

    for (const reservation of this.listReservationsByProposal(tenantId, proposalId)) {
      if (reservation.status === 'active') {
        activeSize += reservation.teamSize;
      } else if (reservation.status === 'pending') {
        pendingSize += reservation.teamSize;
      }
    }

    return { activeSize, pendingSize, totalSize: activeSize + pendingSize };
  }

  // ---------------------------------------------------------------------------
  // Test / maintenance helpers
  // ---------------------------------------------------------------------------

  /** Clears all data for a tenant. Intended for tests only. */
  clearTenant(tenantId: string): void {
    this.buckets.delete(tenantId);
  }

  /** Clears all data for all tenants. Intended for tests only. */
  clearAll(): void {
    this.buckets.clear();
  }
}