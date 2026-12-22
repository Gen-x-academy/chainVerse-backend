import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Model } from 'mongoose';
import { ReferralRewardService, toRewardView } from './referral-reward.service';
import { AuditService } from '../../common/audit/audit.service';
import {
  ReferralReward,
  ReferralRewardDocument,
} from '../schemas/referral-reward.schema';
import {
  ReferralRewardProgramme,
  ReferralRewardProgrammeDocument,
} from '../schemas/referral-reward-programme.schema';
import { ReferralRewardStatus } from '../domain/referral-reward-state';
import { RewardRoundingMode } from '../domain/referral-reward-policy';
import { AuditContext } from '../../common/audit/audit-context';
import {
  BusinessRuleException,
  ResourceConflictException,
  ResourceNotFoundException,
} from '../../common/errors/domain.exception';

// ── Helpers ───────────────────────────────────────────────────────────────────

const TENANT_ID = 'org-1';
const EMPLOYER_ID = 'employer:emp-1';
const NOW = new Date('2024-06-01T12:00:00.000Z');
const FAR_FUTURE = new Date('2025-06-01T12:00:00.000Z');

const mockActor: AuditContext = {
  actorId: 'user-finance-1',
  actorEmail: null,
  actorRole: 'finance-staff',
  requestId: 'req-1',
  ip: null,
  userAgent: null,
};

function makeProgramme(
  overrides: Partial<ReferralRewardProgrammeDocument> = {},
): ReferralRewardProgrammeDocument {
  return {
    id: 'prog-1',
    tenantId: TENANT_ID,
    employerId: EMPLOYER_ID,
    assetCode: 'USDC',
    assetIssuer: 'GABC',
    maxRewardAmount: 10_000,
    feeRate: 0.02,
    retentionDays: 90,
    expiryDays: 365,
    challengeWindowHours: 72,
    roundingMode: RewardRoundingMode.HALF_EVEN,
    payerRef: 'payer-secret-ref',
    isActive: true,
    version: 1,
    createdBy: 'admin-1',
    ...overrides,
  } as unknown as ReferralRewardProgrammeDocument;
}

function makeReward(
  overrides: Partial<ReferralRewardDocument> = {},
): ReferralRewardDocument {
  const base = {
    id: 'reward-1',
    tenantId: TENANT_ID,
    employerId: EMPLOYER_ID,
    referralId: 'referral-1',
    placementId: 'placement:p-1',
    candidateId: 'candidate:c-1',
    refereeId: 'user-referee-1',
    programmeId: 'prog-1',
    assetCode: 'USDC',
    assetIssuer: 'GABC',
    grossAmount: 1_000,
    feeAmount: 20,
    netAmount: 980,
    status: ReferralRewardStatus.RESERVED,
    idempotencyKey: 'idem-1',
    retentionUnlocksAt: FAR_FUTURE,
    expiresAt: FAR_FUTURE,
    placementConfirmedAt: null,
    conditionsMetAt: null,
    challengeWindowClosesAt: null,
    activeDispute: null,
    settlement: null,
    refund: null,
    version: 1,
    createdBy: 'system',
    transitions: [],
    createdAt: NOW,
    updatedAt: NOW,
    payerRef: 'payer-ref',
    recipientPayoutRef: null,
  };
  return { ...base, ...overrides } as unknown as ReferralRewardDocument;
}

// ── Service factory ───────────────────────────────────────────────────────────

function makeExec<T>(result: T) {
  return { exec: jest.fn().mockResolvedValue(result) };
}

function makeQueryChain<T>(result: T) {
  const chain = {
    sort: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
  };
  return chain;
}

type MockModel<T> = Partial<
  jest.Mocked<
    Model<T> & {
      findOneAndUpdate: jest.Mock;
      find: jest.Mock;
      findOne: jest.Mock;
      countDocuments: jest.Mock;
      updateOne: jest.Mock;
    }
  >
> & { prototype?: { save: jest.Mock } };

function buildMockModel<T>(proto = {}): MockModel<T> {
  const save = jest.fn();
  const mockFn = jest.fn().mockImplementation((data) => ({
    ...data,
    save,
  }));
  mockFn.prototype = { save };
  Object.assign(mockFn, {
    findOne: jest.fn(),
    find: jest.fn(),
    findOneAndUpdate: jest.fn(),
    countDocuments: jest.fn(),
    updateOne: jest.fn(),
    ...proto,
  });
  return mockFn as unknown as MockModel<T>;
}

async function buildService(
  rewardModelOverrides: Partial<MockModel<ReferralRewardDocument>> = {},
  programmeModelOverrides: Partial<MockModel<ReferralRewardProgrammeDocument>> = {},
) {
  const rewardModel = buildMockModel<ReferralRewardDocument>(rewardModelOverrides);
  const programmeModel = buildMockModel<ReferralRewardProgrammeDocument>(
    programmeModelOverrides,
  );

  const auditMock: Partial<jest.Mocked<AuditService>> = {
    record: jest.fn().mockResolvedValue(null),
  };
  const eventsMock: Partial<jest.Mocked<EventEmitter2>> = {
    emit: jest.fn(),
  };

  const module: TestingModule = await Test.createTestingModule({
    providers: [
      ReferralRewardService,
      { provide: getModelToken(ReferralReward.name), useValue: rewardModel },
      {
        provide: getModelToken(ReferralRewardProgramme.name),
        useValue: programmeModel,
      },
      { provide: AuditService, useValue: auditMock },
      { provide: EventEmitter2, useValue: eventsMock },
    ],
  }).compile();

  return {
    service: module.get(ReferralRewardService),
    rewardModel: rewardModel as unknown as jest.Mocked<Model<ReferralRewardDocument>>,
    programmeModel: programmeModel as unknown as jest.Mocked<Model<ReferralRewardProgrammeDocument>>,
    audit: auditMock as jest.Mocked<AuditService>,
    events: eventsMock as jest.Mocked<EventEmitter2>,
  };
}

// ── toRewardView privacy gate ─────────────────────────────────────────────────

describe('toRewardView', () => {
  it('excludes payerRef and recipientPayoutRef', () => {
    const reward = makeReward({ payerRef: 'secret', recipientPayoutRef: 'also-secret' } as unknown as Partial<ReferralRewardDocument>);
    const view = toRewardView(reward);
    expect((view as unknown as Record<string, unknown>)['payerRef']).toBeUndefined();
    expect((view as unknown as Record<string, unknown>)['recipientPayoutRef']).toBeUndefined();
  });

  it('excludes assetIssuer', () => {
    const view = toRewardView(makeReward());
    expect((view as unknown as Record<string, unknown>)['assetIssuer']).toBeUndefined();
  });

  it('omits settlement transactionRef from public view', () => {
    const reward = makeReward({
      status: ReferralRewardStatus.SETTLED,
      settlement: { settledAt: NOW, transactionRef: 'secret-tx', settledBy: 'actor' },
    });
    const view = toRewardView(reward);
    expect(view.settlement).not.toBeNull();
    expect(
      (view.settlement as Record<string, unknown>)['transactionRef'],
    ).toBeUndefined();
  });

  it('omits dispute openedBy and evidenceRef from public view', () => {
    const reward = makeReward({
      activeDispute: {
        disputeId: 'd-1',
        reason: 'placement_disputed' as unknown as never,
        openedAt: NOW,
        openedBy: 'private-actor',
        evidenceRef: 'private-ref',
      },
    });
    const view = toRewardView(reward);
    expect((view.activeDispute as unknown as Record<string, unknown>)?.['openedBy']).toBeUndefined();
    expect((view.activeDispute as unknown as Record<string, unknown>)?.['evidenceRef']).toBeUndefined();
  });
});

// ── reserve ───────────────────────────────────────────────────────────────────

describe('ReferralRewardService.reserve', () => {
  it('creates a reservation and returns a public view', async () => {
    const programme = makeProgramme();
    const { service, rewardModel, programmeModel, audit, events } =
      await buildService();

    // getActiveProgramme
    jest
      .spyOn(service, 'getActiveProgramme')
      .mockResolvedValue(programme);

    // No existing idempotency key
    (rewardModel.findOne as jest.Mock).mockReturnValue(makeExec(null));

    const savedReward = makeReward();
    const saveFn = jest.fn().mockResolvedValue(savedReward);
    (rewardModel as unknown as jest.Mock).mockImplementation(() => ({
      save: saveFn,
    }));

    const result = await service.reserve(
      TENANT_ID,
      EMPLOYER_ID,
      {
        referralId: 'referral-1',
        placementId: 'placement:p-1',
        candidateId: 'candidate:c-1',
        refereeId: 'user-referee-1',
        grossAmount: 1_000,
        idempotencyKey: 'idem-1',
        reason: 'test',
      },
      mockActor,
    );

    expect(result.status).toBe(ReferralRewardStatus.RESERVED);
    expect(result.grossAmount).toBe(1_000);
    expect((result as unknown as Record<string, unknown>)['payerRef']).toBeUndefined();
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(
      'career.referral_reward.reserved',
      expect.objectContaining({ tenantId: TENANT_ID }),
    );
  });

  it('replays safely when idempotency key matches same referral', async () => {
    const existing = makeReward();
    const { service, rewardModel } = await buildService();
    jest.spyOn(service, 'getActiveProgramme').mockResolvedValue(makeProgramme());
    (rewardModel.findOne as jest.Mock).mockReturnValue(makeExec(existing));

    const result = await service.reserve(
      TENANT_ID,
      EMPLOYER_ID,
      {
        referralId: 'referral-1',
        placementId: 'placement:p-1',
        candidateId: 'candidate:c-1',
        refereeId: 'user-referee-1',
        grossAmount: 1_000,
        idempotencyKey: 'idem-1',
      },
      mockActor,
    );

    expect(result.id).toBe('reward-1');
  });

  it('throws conflict when idempotency key reused for different referral', async () => {
    const existing = makeReward({ referralId: 'other-referral' });
    const { service, rewardModel } = await buildService();
    jest.spyOn(service, 'getActiveProgramme').mockResolvedValue(makeProgramme());
    (rewardModel.findOne as jest.Mock).mockReturnValue(makeExec(existing));

    await expect(
      service.reserve(
        TENANT_ID,
        EMPLOYER_ID,
        {
          referralId: 'referral-new',
          placementId: 'placement:p-1',
          candidateId: 'candidate:c-1',
          refereeId: 'user-referee-1',
          grossAmount: 1_000,
          idempotencyKey: 'idem-1',
        },
        mockActor,
      ),
    ).rejects.toThrow(ResourceConflictException);
  });

  it('throws when grossAmount exceeds programme cap', async () => {
    const { service } = await buildService();
    jest
      .spyOn(service, 'getActiveProgramme')
      .mockResolvedValue(makeProgramme({ maxRewardAmount: 500 }));

    await expect(
      service.reserve(
        TENANT_ID,
        EMPLOYER_ID,
        {
          referralId: 'r',
          placementId: 'placement:p-1',
          candidateId: 'candidate:c-1',
          refereeId: 'u',
          grossAmount: 1_000,
          idempotencyKey: 'ik-1',
        },
        mockActor,
      ),
    ).rejects.toThrow();
  });

  it('denies non-finance-staff actor', async () => {
    const { service } = await buildService();
    jest.spyOn(service, 'getActiveProgramme').mockResolvedValue(makeProgramme());

    const unauthorised: AuditContext = { ...mockActor, actorRole: 'student' };
    await expect(
      service.reserve(
        TENANT_ID,
        EMPLOYER_ID,
        {
          referralId: 'r',
          placementId: 'placement:p-1',
          candidateId: 'candidate:c-1',
          refereeId: 'u',
          grossAmount: 100,
          idempotencyKey: 'ik-2',
        },
        unauthorised,
      ),
    ).rejects.toThrow();
  });
});

// ── recordConditionsMet ───────────────────────────────────────────────────────

describe('ReferralRewardService.recordConditionsMet', () => {
  it('throws if placement not confirmed', async () => {
    const reward = makeReward({ placementConfirmedAt: undefined });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);
    jest.spyOn(service, 'getActiveProgramme').mockResolvedValue(makeProgramme());

    await expect(
      service.recordConditionsMet(
        TENANT_ID,
        'reward-1',
        { metAt: new Date().toISOString(), reason: 'test' },
        mockActor,
      ),
    ).rejects.toThrow(BusinessRuleException);
  });

  it('throws if retention window has not elapsed', async () => {
    const reward = makeReward({
      placementConfirmedAt: new Date('2024-01-01'),
      retentionUnlocksAt: new Date('2099-01-01'),
    });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);
    jest.spyOn(service, 'getActiveProgramme').mockResolvedValue(makeProgramme());

    await expect(
      service.recordConditionsMet(
        TENANT_ID,
        'reward-1',
        { metAt: new Date('2024-06-01').toISOString(), reason: 'test' },
        mockActor,
      ),
    ).rejects.toThrow(BusinessRuleException);
  });
});

// ── release ───────────────────────────────────────────────────────────────────

describe('ReferralRewardService.release', () => {
  it('throws if conditions not met', async () => {
    const reward = makeReward({ conditionsMetAt: undefined });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);

    await expect(
      service.release(
        TENANT_ID,
        'reward-1',
        { transactionRef: 'tx-1', reason: 'challenge window closed' },
        mockActor,
      ),
    ).rejects.toThrow(BusinessRuleException);
  });

  it('throws if challenge window still open', async () => {
    const reward = makeReward({
      conditionsMetAt: new Date('2024-01-01'),
      challengeWindowClosesAt: new Date('2099-01-01'),
    });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);

    await expect(
      service.release(
        TENANT_ID,
        'reward-1',
        { transactionRef: 'tx-1', reason: 'challenge window closed' },
        mockActor,
      ),
    ).rejects.toThrow(BusinessRuleException);
  });

  it('throws if reward is disputed', async () => {
    const reward = makeReward({
      status: ReferralRewardStatus.DISPUTED,
      conditionsMetAt: new Date('2024-01-01'),
      challengeWindowClosesAt: new Date('2024-01-02'),
    });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);

    await expect(
      service.release(
        TENANT_ID,
        'reward-1',
        { transactionRef: 'tx-1', reason: 'test' },
        mockActor,
      ),
    ).rejects.toThrow(BusinessRuleException);
  });

  it('throws if reward is already settled (terminal)', async () => {
    const reward = makeReward({ status: ReferralRewardStatus.SETTLED });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);

    await expect(
      service.release(
        TENANT_ID,
        'reward-1',
        { transactionRef: 'tx-1', reason: 'test' },
        mockActor,
      ),
    ).rejects.toThrow(BusinessRuleException);
  });
});

// ── openDispute ───────────────────────────────────────────────────────────────

describe('ReferralRewardService.openDispute', () => {
  it('throws when a dispute is already open', async () => {
    const reward = makeReward({
      status: ReferralRewardStatus.DISPUTED,
      activeDispute: {
        disputeId: 'd-existing',
        reason: 'placement_disputed' as unknown as never,
        openedAt: NOW,
        openedBy: 'actor',
      },
    });
    const { service, rewardModel } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);

    await expect(
      service.openDispute(
        TENANT_ID,
        'reward-1',
        {
          reason: 'placement_disputed' as unknown as never,
          evidenceRef: 'ev-ref-1',
          summary: 'duplicate dispute attempt',
        },
        { ...mockActor, actorRole: 'moderator' },
      ),
    ).rejects.toThrow(ResourceConflictException);
  });

  it('throws when status is terminal', async () => {
    const reward = makeReward({ status: ReferralRewardStatus.SETTLED });
    const { service } = await buildService();
    jest.spyOn(service, 'findOwned').mockResolvedValue(reward);

    await expect(
      service.openDispute(
        TENANT_ID,
        'reward-1',
        {
          reason: 'placement_disputed' as unknown as never,
          evidenceRef: 'ev-ref',
          summary: 'too late',
        },
        { ...mockActor, actorRole: 'moderator' },
      ),
    ).rejects.toThrow(BusinessRuleException);
  });
});

// ── tenant isolation ──────────────────────────────────────────────────────────

describe('Tenant isolation', () => {
  it('findOwned throws not-found for wrong tenant', async () => {
    const { service, rewardModel } = await buildService();
    (rewardModel.findOne as jest.Mock).mockReturnValue(makeExec(null));

    await expect(
      service.findOwned('wrong-tenant', 'reward-1'),
    ).rejects.toThrow(ResourceNotFoundException);
  });

  it('list scopes query to tenantId', async () => {
    const { service, rewardModel } = await buildService();
    const chain = makeQueryChain([]);
    (rewardModel.find as jest.Mock).mockReturnValue(chain);
    (rewardModel.countDocuments as jest.Mock).mockReturnValue(makeExec(0));

    await service.list(TENANT_ID, EMPLOYER_ID, {}, mockActor);

    const [filter] = (rewardModel.find as jest.Mock).mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(filter['tenantId']).toBe(TENANT_ID);
    expect(filter['employerId']).toBe(EMPLOYER_ID);
  });
});

// ── expiry job ────────────────────────────────────────────────────────────────

describe('ReferralRewardExpiryJob', () => {
  it('advances RESERVED past-expiry rewards to EXPIRED', async () => {
    // The job is tested here as a lightweight unit; integration tests cover cursor behaviour.
    const { ReferralRewardExpiryJob: Job } = await import(
      '../jobs/referral-reward-expiry.job'
    );

    const expiredReward = makeReward({
      expiresAt: new Date('2000-01-01'),
    });
    const updatedReward = makeReward({
      status: ReferralRewardStatus.EXPIRED,
      version: 2,
    });

    const cursorMock = {
      [Symbol.asyncIterator]: jest
        .fn()
        .mockReturnValue(
          (async function* () {
            yield expiredReward;
          })(),
        ),
    };

    const rewardModel = {
      find: jest.fn().mockReturnValue({ cursor: jest.fn().mockReturnValue(cursorMock) }),
      findOneAndUpdate: jest.fn().mockReturnValue(makeExec(updatedReward)),
    };
    const audit = { record: jest.fn().mockResolvedValue(null) };
    const events = { emit: jest.fn() };

    const job = new Job(
      rewardModel as unknown as Model<ReferralRewardDocument>,
      audit as unknown as AuditService,
      events as unknown as EventEmitter2,
    );

    await job.expireReservedRewards();

    expect(rewardModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ReferralRewardStatus.RESERVED,
      }),
      expect.any(Object),
      { new: true },
    );
    expect(events.emit).toHaveBeenCalledWith(
      'career.referral_reward.expired',
      expect.any(Object),
    );
  });
});
