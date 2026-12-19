import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { CapstoneProposalController } from './capstone-proposal.controller';
import {
  CapstoneProposalService,
  ProposalActor,
  ProposalStatus,
  SubmitProposalInput,
  WithdrawProposalInput,
  ResubmitProposalInput,
  TimelineQuery,
  WorkloadLimits,
} from './capstone-proposal.service';

/**
 * In-memory reference implementation of the persistence port used by the
 * service. It mirrors the transactional guarantees expected from the real
 * repository (unique active submission per proposal, idempotency key
 * uniqueness, optimistic version checks) so that concurrency and idempotency
 * behaviour can be exercised deterministically in unit tests.
 */
class InMemoryProposalStore {
  proposals = new Map<string, any>();
  submissions = new Map<string, any>();
  idempotency = new Map<string, any>();
  timeline = new Map<string, any[]>();
  reservations = new Map<string, any[]>();
  memberships = new Map<string, any[]>();
  audit: any[] = [];
  private seq = 0;

  nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }

  async transaction<T>(fn: (tx: InMemoryProposalStore) => Promise<T>): Promise<T> {
    // Snapshot for rollback on failure.
    const snapshot = {
      proposals: new Map(this.proposals),
      submissions: new Map(this.submissions),
      idempotency: new Map(this.idempotency),
      timeline: new Map(Array.from(this.timeline.entries()).map(([k, v]) => [k, [...v]])),
      reservations: new Map(Array.from(this.reservations.entries()).map(([k, v]) => [k, [...v]])),
      memberships: new Map(Array.from(this.memberships.entries()).map(([k, v]) => [k, [...v]])),
      audit: [...this.audit],
      seq: this.seq,
    };
    try {
      return await fn(this);
    } catch (err) {
      this.proposals = snapshot.proposals;
      this.submissions = snapshot.submissions;
      this.idempotency = snapshot.idempotency;
      this.timeline = snapshot.timeline;
      this.reservations = snapshot.reservations;
      this.memberships = snapshot.memberships;
      this.audit = snapshot.audit;
      this.seq = snapshot.seq;
      throw err;
    }
  }
}

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

const ownerActor: ProposalActor = {
  userId: 'user-owner',
  tenantId: TENANT_A,
  roles: ['STUDENT'],
  permissions: ['proposal:submit', 'proposal:withdraw', 'proposal:resubmit', 'proposal:read'],
};

const reviewerActor: ProposalActor = {
  userId: 'user-reviewer',
  tenantId: TENANT_A,
  roles: ['REVIEWER'],
  permissions: ['proposal:read', 'proposal:review', 'proposal:timeline:read'],
};

const adminActor: ProposalActor = {
  userId: 'user-admin',
  tenantId: TENANT_A,
  roles: ['ADMIN'],
  permissions: [
    'proposal:submit',
    'proposal:withdraw',
    'proposal:resubmit',
    'proposal:read',
    'proposal:review',
    'proposal:timeline:read',
    'workload:override',
  ],
};

const otherTenantActor: ProposalActor = {
  userId: 'user-other',
  tenantId: TENANT_B,
  roles: ['ADMIN'],
  permissions: [
    'proposal:submit',
    'proposal:withdraw',
    'proposal:resubmit',
    'proposal:read',
    'proposal:review',
    'proposal:timeline:read',
  ],
};

const noPermissionActor: ProposalActor = {
  userId: 'user-noperm',
  tenantId: TENANT_A,
  roles: [],
  permissions: [],
};

const defaultLimits: WorkloadLimits = {
  maxConcurrentProjects: 2,
  maxWeeklyHours: 20,
  maxAcademicPeriodCredits: 30,
  maxTeamSize: 4,
  maxSupervisionCapacity: 5,
};

function makeSubmitInput(overrides: Partial<SubmitProposalInput> = {}): SubmitProposalInput {
  return {
    proposalId: 'proposal-1',
    tenantId: TENANT_A,
    title: 'Distributed Ledger Research',
    abstract: 'A study of consensus protocols.',
    formVersion: 'form-v3',
    callVersion: 'call-2026-spring',
    idempotencyKey: 'idem-1',
    teamMemberIds: ['user-owner'],
    weeklyHours: 8,
    academicPeriodCredits: 12,
    supervisorId: 'supervisor-1',
    consent: {
      consentVersion: 'consent-v2',
      acceptedAt: '2026-01-01T00:00:00.000Z',
      acceptedBy: 'user-owner',
    },
    ...overrides,
  };
}

describe('CapstoneProposalService', () => {
  let service: CapstoneProposalService;
  let store: InMemoryProposalStore;
  let moduleRef: TestingModule;

  beforeEach(async () => {
    store = new InMemoryProposalStore();
    moduleRef = await Test.createTestingModule({
      controllers: [CapstoneProposalController],
      providers: [
        CapstoneProposalService,
        { provide: 'CAPSTONE_PROPOSAL_STORE', useValue: store },
        { provide: 'CAPSTONE_WORKLOAD_LIMITS', useValue: defaultLimits },
      ],
    }).compile();

    service = moduleRef.get(CapstoneProposalService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  describe('atomic submission (CAPSTONE-038)', () => {
    it('submits a valid proposal and freezes form and call versions', async () => {
      const result = await service.submit(ownerActor, makeSubmitInput());

      expect(result.status).toBe(ProposalStatus.SUBMITTED);
      expect(result.formVersion).toBe('form-v3');
      expect(result.callVersion).toBe('call-2026-spring');
      expect(result.submissionId).toBeDefined();

      const stored = store.proposals.get('proposal-1');
      expect(stored).toBeDefined();
      expect(stored.formVersion).toBe('form-v3');
      expect(stored.callVersion).toBe('call-2026-spring');
      expect(stored.status).toBe(ProposalStatus.SUBMITTED);
    });

    it('rejects submission when required fields are missing', async () => {
      await expect(
        service.submit(ownerActor, makeSubmitInput({ title: '' })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(store.proposals.size).toBe(0);
    });

    it('rejects submission with an unsupported form version', async () => {
      await expect(
        service.submit(ownerActor, makeSubmitInput({ formVersion: 'form-v0' })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(store.proposals.size).toBe(0);
    });

    it('rejects submission with a stale call version', async () => {
      await expect(
        service.submit(ownerActor, makeSubmitInput({ callVersion: 'call-2025-fall' })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(store.proposals.size).toBe(0);
    });

    it('rejects a duplicate active submission for the same proposal', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      await expect(
        service.submit(ownerActor, makeSubmitInput({ idempotencyKey: 'idem-2' })),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(store.submissions.size).toBe(1);
    });

    it('rolls back all writes when a downstream validation fails', async () => {
      const failingStore = new InMemoryProposalStore();
      const originalTransaction = failingStore.transaction.bind(failingStore);
      failingStore.transaction = async (fn) =>
        originalTransaction(async (tx) => {
          const result = await fn(tx);
          throw new Error('simulated persistence failure');
        });

      const failingModule = await Test.createTestingModule({
        providers: [
          CapstoneProposalService,
          { provide: 'CAPSTONE_PROPOSAL_STORE', useValue: failingStore },
          { provide: 'CAPSTONE_WORKLOAD_LIMITS', useValue: defaultLimits },
        ],
      }).compile();
      const failingService = failingModule.get(CapstoneProposalService);

      await expect(failingService.submit(ownerActor, makeSubmitInput())).rejects.toThrow(
        'simulated persistence failure',
      );
      expect(failingStore.proposals.size).toBe(0);
      expect(failingStore.submissions.size).toBe(0);
      expect(failingStore.audit.length).toBe(0);

      await failingModule.close();
    });

    it('records an audit entry without private payloads', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      expect(store.audit.length).toBeGreaterThan(0);
      const entry = store.audit[store.audit.length - 1];
      expect(entry.action).toBe('proposal.submitted');
      expect(entry.tenantId).toBe(TENANT_A);
      expect(JSON.stringify(entry)).not.toContain('A study of consensus protocols.');
      expect(JSON.stringify(entry)).not.toContain('consent-v2');
    });
  });

  describe('idempotency (CAPSTONE-038)', () => {
    it('replays the original result for a repeated idempotency key', async () => {
      const first = await service.submit(ownerActor, makeSubmitInput());
      const second = await service.submit(ownerActor, makeSubmitInput());

      expect(second.submissionId).toBe(first.submissionId);
      expect(store.submissions.size).toBe(1);
      expect(store.audit.filter((a) => a.action === 'proposal.submitted').length).toBe(1);
    });

    it('rejects reuse of an idempotency key with a different payload', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      await expect(
        service.submit(ownerActor, makeSubmitInput({ title: 'A completely different title' })),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('handles concurrent identical submissions without duplicating side effects', async () => {
      const results = await Promise.all([
        service.submit(ownerActor, makeSubmitInput()),
        service.submit(ownerActor, makeSubmitInput()),
        service.submit(ownerActor, makeSubmitInput()),
      ]);

      const ids = new Set(results.map((r) => r.submissionId));
      expect(ids.size).toBe(1);
      expect(store.submissions.size).toBe(1);
      expect(store.audit.filter((a) => a.action === 'proposal.submitted').length).toBe(1);
    });

    it('handles concurrent submissions with different keys by allowing only one active submission', async () => {
      const settled = await Promise.allSettled([
        service.submit(ownerActor, makeSubmitInput({ idempotencyKey: 'idem-a' })),
        service.submit(ownerActor, makeSubmitInput({ idempotencyKey: 'idem-b' })),
      ]);

      const fulfilled = settled.filter((s) => s.status === 'fulfilled');
      const rejected = settled.filter((s) => s.status === 'rejected');

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
      expect(store.submissions.size).toBe(1);
    });
  });

  describe('withdrawal and resubmission (CAPSTONE-039)', () => {
    it('allows withdrawal before the configured cutoff', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      const withdrawn = await service.withdraw(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        reason: 'Team unavailable',
        idempotencyKey: 'withdraw-1',
        now: new Date('2026-02-01T00:00:00.000Z'),
      } as WithdrawProposalInput);

      expect(withdrawn.status).toBe(ProposalStatus.WITHDRAWN);
      expect(store.proposals.get('proposal-1').status).toBe(ProposalStatus.WITHDRAWN);
    });

    it('rejects withdrawal after the configured cutoff', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      await expect(
        service.withdraw(ownerActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
          reason: 'Too late',
          idempotencyKey: 'withdraw-late',
          now: new Date('2026-12-31T00:00:00.000Z'),
        } as WithdrawProposalInput),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(store.proposals.get('proposal-1').status).toBe(ProposalStatus.SUBMITTED);
    });

    it('is idempotent on repeated withdrawal with the same key', async () => {
      await service.submit(ownerActor, makeSubmitInput());
      const input = {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        reason: 'Team unavailable',
        idempotencyKey: 'withdraw-1',
        now: new Date('2026-02-01T00:00:00.000Z'),
      } as WithdrawProposalInput;

      const first = await service.withdraw(ownerActor, input);
      const second = await service.withdraw(ownerActor, input);

      expect(second.status).toBe(first.status);
      expect(store.audit.filter((a) => a.action === 'proposal.withdrawn').length).toBe(1);
    });

    it('rejects withdrawal of a proposal that is not active', async () => {
      await expect(
        service.withdraw(ownerActor, {
          proposalId: 'missing',
          tenantId: TENANT_A,
          reason: 'n/a',
          idempotencyKey: 'withdraw-missing',
          now: new Date('2026-02-01T00:00:00.000Z'),
        } as WithdrawProposalInput),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('allows linked resubmission when policy permits and resets stale consent and decisions', async () => {
      await service.submit(ownerActor, makeSubmitInput());
      await service.withdraw(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        reason: 'Revise',
        idempotencyKey: 'withdraw-1',
        now: new Date('2026-02-01T00:00:00.000Z'),
      } as WithdrawProposalInput);

      const resubmitted = await service.resubmit(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        idempotencyKey: 'resubmit-1',
        formVersion: 'form-v3',
        callVersion: 'call-2026-spring',
        consent: {
          consentVersion: 'consent-v3',
          acceptedAt: '2026-02-02T00:00:00.000Z',
          acceptedBy: 'user-owner',
        },
        now: new Date('2026-02-02T00:00:00.000Z'),
      } as ResubmitProposalInput);

      expect(resubmitted.status).toBe(ProposalStatus.SUBMITTED);
      expect(resubmitted.previousSubmissionId).toBeDefined();
      expect(resubmitted.consent.consentVersion).toBe('consent-v3');
      expect(resubmitted.decisions).toEqual([]);
    });

    it('rejects resubmission when policy forbids it', async () => {
      await service.submit(ownerActor, makeSubmitInput());
      await service.withdraw(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        reason: 'Revise',
        idempotencyKey: 'withdraw-1',
        now: new Date('2026-02-01T00:00:00.000Z'),
      } as WithdrawProposalInput);

      await expect(
        service.resubmit(ownerActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
          idempotencyKey: 'resubmit-2',
          formVersion: 'form-v3',
          callVersion: 'call-2026-spring',
          consent: {
            consentVersion: 'consent-v2',
            acceptedAt: '2026-02-02T00:00:00.000Z',
            acceptedBy: 'user-owner',
          },
          now: new Date('2026-12-31T00:00:00.000Z'),
        } as ResubmitProposalInput),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects resubmission that copies stale consent', async () => {
      await service.submit(ownerActor, makeSubmitInput());
      await service.withdraw(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        reason: 'Revise',
        idempotencyKey: 'withdraw-1',
        now: new Date('2026-02-01T00:00:00.000Z'),
      } as WithdrawProposalInput);

      await expect(
        service.resubmit(ownerActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
          idempotencyKey: 'resubmit-stale',
          formVersion: 'form-v3',
          callVersion: 'call-2026-spring',
          consent: {
            consentVersion: 'consent-v2',
            acceptedAt: '2026-01-01T00:00:00.000Z',
            acceptedBy: 'user-owner',
          },
          now: new Date('2026-02-02T00:00:00.000Z'),
        } as ResubmitProposalInput),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects resubmission of a proposal that was never withdrawn', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      await expect(
        service.resubmit(ownerActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
          idempotencyKey: 'resubmit-active',
          formVersion: 'form-v3',
          callVersion: 'call-2026-spring',
          consent: {
            consentVersion: 'consent-v3',
            acceptedAt: '2026-02-02T00:00:00.000Z',
            acceptedBy: 'user-owner',
          },
          now: new Date('2026-02-02T00:00:00.000Z'),
        } as ResubmitProposalInput),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('history and status timeline (CAPSTONE-040)', () => {
    beforeEach(async () => {
      await service.submit(ownerActor, makeSubmitInput());
      await service.withdraw(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        reason: 'Revise',
        idempotencyKey: 'withdraw-1',
        now: new Date('2026-02-01T00:00:00.000Z'),
      } as WithdrawProposalInput);
      await service.resubmit(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        idempotencyKey: 'resubmit-1',
        formVersion: 'form-v3',
        callVersion: 'call-2026-spring',
        consent: {
          consentVersion: 'consent-v3',
          acceptedAt: '2026-02-02T00:00:00.000Z',
          acceptedBy: 'user-owner',
        },
        now: new Date('2026-02-02T00:00:00.000Z'),
      } as ResubmitProposalInput);
    });

    it('returns timeline entries in stable chronological order', async () => {
      const timeline = await service.getTimeline(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
      } as TimelineQuery);

      expect(timeline.items.length).toBeGreaterThanOrEqual(3);
      const timestamps = timeline.items.map((i) => new Date(i.occurredAt).getTime());
      const sorted = [...timestamps].sort((a, b) => a - b);
      expect(timestamps).toEqual(sorted);
    });

    it('filters timeline entries by actor permissions', async () => {
      const ownerTimeline = await service.getTimeline(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
      } as TimelineQuery);
      const reviewerTimeline = await service.getTimeline(reviewerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
      } as TimelineQuery);

      expect(ownerTimeline.items.every((i) => i.visibility !== 'REVIEWER_ONLY')).toBe(true);
      expect(reviewerTimeline.items.some((i) => i.visibility === 'REVIEWER_ONLY')).toBe(true);
    });

    it('supports cursor pagination without duplicates or gaps', async () => {
      const page1 = await service.getTimeline(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        limit: 2,
      } as TimelineQuery);

      expect(page1.items.length).toBe(2);
      expect(page1.nextCursor).toBeDefined();

      const page2 = await service.getTimeline(ownerActor, {
        proposalId: 'proposal-1',
        tenantId: TENANT_A,
        limit: 2,
        cursor: page1.nextCursor,
      } as TimelineQuery);

      const ids = new Set([...page1.items, ...page2.items].map((i) => i.id));
      expect(ids.size).toBe(page1.items.length + page2.items.length);
    });

    it('rejects an invalid cursor', async () => {
      await expect(
        service.getTimeline(ownerActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
          cursor: 'not-a-valid-cursor',
        } as TimelineQuery),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('authorization and tenant isolation', () => {
    it('denies by default when the actor has no permissions', async () => {
      await expect(service.submit(noPermissionActor, makeSubmitInput())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('denies submission when the actor lacks proposal:submit', async () => {
      const actor: ProposalActor = { ...ownerActor, permissions: ['proposal:read'] };
      await expect(service.submit(actor, makeSubmitInput())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('denies withdrawal when the actor lacks proposal:withdraw', async () => {
      await service.submit(ownerActor, makeSubmitInput());
      const actor: ProposalActor = { ...ownerActor, permissions: ['proposal:read'] };

      await expect(
        service.withdraw(actor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
          reason: 'nope',
          idempotencyKey: 'withdraw-denied',
          now: new Date('2026-02-01T00:00:00.000Z'),
        } as WithdrawProposalInput),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('denies timeline access when the actor lacks proposal:timeline:read', async () => {
      await service.submit(ownerActor, makeSubmitInput());
      const actor: ProposalActor = { ...ownerActor, permissions: ['proposal:read'] };

      await expect(
        service.getTimeline(actor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
        } as TimelineQuery),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('enforces tenant boundaries on submission', async () => {
      await expect(
        service.submit(otherTenantActor, makeSubmitInput({ tenantId: TENANT_A })),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('enforces tenant boundaries on reads', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      await expect(
        service.getTimeline(otherTenantActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_A,
        } as TimelineQuery),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('does not leak proposals across tenants', async () => {
      await service.submit(ownerActor, makeSubmitInput());

      await expect(
        service.withdraw(otherTenantActor, {
          proposalId: 'proposal-1',
          tenantId: TENANT_B,
          reason: 'cross-tenant',
          idempotencyKey: 'withdraw-cross',
          now: new Date('2026-02-01T00:00:00.000Z'),
        } as WithdrawProposalInput),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('workload limits (CAPSTONE-046)', () => {
    it('rejects submission when concurrent-project limit is exceeded', async () => {
      await service.submit(ownerActor, makeSubmitInput({ proposalId: 'p-1', idempotencyKey: 'k-1' }));
      await service.submit(ownerActor, makeSubmitInput({ proposalId: 'p-2', idempotencyKey: 'k-2' }));

      await expect(
        service.submit(ownerActor, makeSubmitInput({ proposalId: 'p-3', idempotencyKey: 'k-3' })),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects submission when weekly time limit is exceeded', async () => {
      await expect(
        service.submit(ownerActor, makeSubmitInput({ weeklyHours: 25 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects submission when academic-period credit limit is exceeded', async () => {
      await expect(
        service.submit(ownerActor, makeSubmitInput({ academicPeriodCredits: 45 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects submission when team size limit is exceeded', async () => {
      await expect(
        service.submit(
          ownerActor,
          makeSubmitInput({
            teamMemberIds: ['u1', 'u2', 'u3', 'u4', 'u5'],
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects submission when supervision capacity is exhausted', async () => {
      for (let i = 0; i < defaultLimits.maxSupervisionCapacity; i += 1) {
        await service.submit(
          ownerActor,
          makeSubmitInput({
            proposalId: `cap-${i}`,
            idempotencyKey: `cap-key-${i}`,
            supervisorId: 'supervisor-full',
            teamMemberIds: ['user-owner'],
          }),
        );
      }

      await expect(
        service.submit(
          ownerActor,
          makeSubmitInput({
            proposalId: 'cap-overflow',
            idempotencyKey: 'cap-overflow-key',
            supervisorId: 'supervisor-full',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('counts pending reservations toward workload limits', async () => {
      store.reservations.set('user-owner', [
        { id: 'res-1', tenantId: TENANT_A, weeklyHours: 10, academicPeriodCredits: 10, status: 'PENDING' },
      ]);

      await expect(
        service.submit(ownerActor, makeSubmitInput({ weeklyHours: 15 })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('prevents concurrent requests from exceeding the concurrent-project limit', async () => {
      const settled = await Promise.allSettled([
        service.submit(ownerActor, makeSubmitInput({ proposalId: 'c-1', idempotencyKey: 'ck-1' })),
        service.submit(ownerActor, makeSubmitInput({ proposalId: 'c-2', idempotencyKey: 'ck-2' })),
        service.submit(ownerActor, makeSubmitInput({ proposalId: 'c-3', idempotencyKey: 'ck-3' })),
      ]);

      const fulfilled = settled.filter((s) => s.status === 'fulfilled');
      expect(fulfilled.length).toBeLessThanOrEqual(defaultLimits.maxConcurrentProjects);
      expect(store.submissions.size).toBeLessThanOrEqual(defaultLimits.maxConcurrentProjects);
    });

    it('prevents concurrent requests from exceeding supervision capacity', async () => {
      const settled = await Promise.allSettled(
        Array.from({ length: defaultLimits.maxSupervisionCapacity + 3 }, (_, i) =>
          service.submit(
            ownerActor,
            makeSubmitInput({
              proposalId: `sup-${i}`,
              idempotencyKey: `sup-key-${i}`,
              supervisorId: 'supervisor-contended',
            }),
          ),
        ),
      );

      const fulfilled = settled.filter((s) => s.status === 'fulfilled');
      expect(fulfilled.length).toBeLessThanOrEqual(defaultLimits.maxSupervisionCapacity);
    });

    it('allows an admin override when explicitly permitted', async () => {
      await service.submit(ownerActor, makeSubmitInput({ proposalId: 'o-1', idempotencyKey: 'ok-1' }));
      await service.submit(ownerActor, makeSubmitInput({ proposalId: 'o-2', idempotencyKey: 'ok-2' }));

      const result = await service.submit(
        adminActor,
        makeSubmitInput({ proposalId: 'o-3', idempotencyKey: 'ok-3', overrideWorkload: true }),
      );

      expect(result.status).toBe(ProposalStatus.SUBMITTED);
    });
  });

  describe('dependency failures', () => {
    it('surfaces a stable error when the store is unavailable', async () => {
      const brokenStore = {
        transaction: async () => {
          throw new Error('store unavailable');
        },
      };

      const brokenModule = await Test.createTestingModule({
        providers: [
          CapstoneProposalService,
          { provide: 'CAPSTONE_PROPOSAL_STORE', useValue: brokenStore },
          { provide: 'CAPSTONE_WORKLOAD_LIMITS', useValue: defaultLimits },
        ],
      }).compile();
      const brokenService = brokenModule.get(CapstoneProposalService);

      await expect(brokenService.submit(ownerActor, makeSubmitInput())).rejects.toThrow(
        'store unavailable',
      );

      await brokenModule.close();
    });
  });

  describe('controller wiring', () => {
    it('exposes submit, withdraw, resubmit and timeline endpoints', () => {
      const controller = moduleRef.get(CapstoneProposalController);
      expect(typeof controller.submit).toBe('function');
      expect(typeof controller.withdraw).toBe('function');
      expect(typeof controller.resubmit).toBe('function');
      expect(typeof controller.timeline).toBe('function');
    });

    it('delegates submission to the service with the authenticated actor', async () => {
      const controller = moduleRef.get(CapstoneProposalController);
      const result = await controller.submit(ownerActor, makeSubmitInput());
      expect(result.status).toBe(ProposalStatus.SUBMITTED);
    });

    it('rejects unauthenticated controller requests', async () => {
      const controller = moduleRef.get(CapstoneProposalController);
      await expect(
        controller.submit(undefined as unknown as ProposalActor, makeSubmitInput()),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});