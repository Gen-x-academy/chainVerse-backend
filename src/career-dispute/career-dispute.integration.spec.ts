import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import {
  ProfessionalReference,
  ProfessionalReferenceSchema,
} from '../career/schemas/professional-reference.schema';
import { CareerReferenceCryptoService } from '../career/services/career-reference-crypto.service';
import { ProfessionalReferenceService } from '../career/services/professional-reference.service';
import {
  ReferralReward,
  ReferralRewardSchema,
} from '../career-referral/schemas/referral-reward.schema';
import { ReferralRewardService } from '../career-referral/services/referral-reward.service';
import { AuditService } from '../common/audit/audit.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import {
  Notification,
  NotificationSchema,
} from '../notification/schemas/notification.schema';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from '../organization-member/schemas/organization-member.schema';
import { SessionService } from '../session/session.service';
import { CareerDisputeCryptoService } from './career-dispute-crypto.service';
import {
  CareerDisputeController,
  RefereeDisputeController,
} from './career-dispute.controller';
import { DAY_MS } from './career-dispute.domain';
import type {
  DisputePageDto,
  DisputeViewDto,
  RefereeDisputeDto,
} from './career-dispute.dto';
import { CareerDispute, CareerDisputeSchema } from './career-dispute.schema';
import { CareerDisputeService } from './career-dispute.service';
import { DisputeNotifierService } from './dispute-notifier.service';
import {
  DisputeSubjects,
  ReferenceDisputeAdapter,
  RewardDisputeAdapter,
} from './dispute-subjects';

const JWT_SECRET = 'dispute-integration-secret-at-least-32-ch';
const CLAIM = 'I never wrote this and my manager threatened me';
const REASONS = 'The placement records support the claimant on this point.';
const oid = () => new Types.ObjectId().toString();
const key = () => `key-${oid()}`;
type Json = Record<string, unknown>;

describe('Career disputes (HTTP + MongoDB)', () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let baseUrl: string;
  let jwt: JwtService;
  let service: CareerDisputeService;
  let rewardService: ReferralRewardService;
  let referenceCrypto: CareerReferenceCryptoService;
  let disputes: Model<CareerDispute>;
  let references: Model<ProfessionalReference>;
  let rewards: Model<ReferralReward>;
  let members: Model<OrganizationMember>;
  let notifications: Model<Notification>;
  const audit = { record: jest.fn() };
  const events = { emit: jest.fn() };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    const models = [
      { name: CareerDispute.name, schema: CareerDisputeSchema },
      { name: ProfessionalReference.name, schema: ProfessionalReferenceSchema },
      { name: ReferralReward.name, schema: ReferralRewardSchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
      { name: Notification.name, schema: NotificationSchema },
    ];
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          load: [
            () => ({
              jwtSecret: JWT_SECRET,
              careerReference: {
                intentSecret: 'x'.repeat(40),
                encryptionKey: Buffer.alloc(32, 7).toString('base64'),
              },
            }),
          ],
        }),
        JwtModule.register({ secret: JWT_SECRET }),
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature(models),
      ],
      controllers: [CareerDisputeController, RefereeDisputeController],
      providers: [
        CareerDisputeService,
        CareerDisputeCryptoService,
        CareerReferenceCryptoService,
        DisputeNotifierService,
        DisputeSubjects,
        ReferenceDisputeAdapter,
        RewardDisputeAdapter,
        { provide: AuditService, useValue: audit },
        { provide: EventEmitter2, useValue: events },
        { provide: SessionService, useValue: {} },
        // As in AppModule: everything needs a JWT unless marked public.
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        // The real owning services, with only what the dispute hooks use.
        {
          provide: ReferralRewardService,
          inject: [getModelToken(ReferralReward.name)],
          useFactory: (model: never) =>
            new ReferralRewardService(
              model,
              {} as never,
              audit as never,
              events as never,
            ),
        },
        {
          provide: ProfessionalReferenceService,
          inject: [getModelToken(ProfessionalReference.name)],
          useFactory: (model: never) =>
            Object.assign(
              Object.create(
                ProfessionalReferenceService.prototype,
              ) as ProfessionalReferenceService,
              { referenceModel: model, audit },
            ),
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    jwt = moduleRef.get(JwtService);
    service = moduleRef.get(CareerDisputeService);
    rewardService = moduleRef.get(ReferralRewardService);
    referenceCrypto = moduleRef.get(CareerReferenceCryptoService);
    disputes = moduleRef.get(getModelToken(CareerDispute.name));
    references = moduleRef.get(getModelToken(ProfessionalReference.name));
    rewards = moduleRef.get(getModelToken(ReferralReward.name));
    members = moduleRef.get(getModelToken(OrganizationMember.name));
    notifications = moduleRef.get(getModelToken(Notification.name));
    await disputes.syncIndexes();
  }, 60_000);

  beforeEach(async () => {
    await Promise.all(
      [disputes, references, rewards, members, notifications].map((model) =>
        (model as Model<unknown>).deleteMany({}),
      ),
    );
    audit.record.mockReset().mockResolvedValue(null);
    events.emit.mockReset();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  // ── helpers ───────────────────────────────────────────────────────────────

  const call = (
    method: 'get' | 'post',
    path: string,
    user: string | null,
    body?: object,
    role = 'student',
  ) => {
    const req = request(baseUrl)[method](`/career/${path}`);
    if (user) {
      const token = jwt.sign({ sub: user, email: 'u@example.test', role });
      void req.set('Authorization', `Bearer ${token}`);
    }
    return req.send(body);
  };
  const errorOf = (res: { body: unknown }) =>
    (res.body as { errorCode?: string }).errorCode;

  async function employer() {
    const org = oid();
    const admin = oid();
    await members.create({ organizationId: org, userId: admin, role: 'admin' });
    return { org, admin };
  }

  async function reward(extra: Json = {}) {
    const { org, admin } = await employer();
    const [referrer, candidate] = [oid(), oid()];
    const doc = await rewards.create({
      tenantId: org,
      employerId: `employer:${oid()}`,
      referralId: oid(),
      placementId: 'placement:1',
      candidateId: `candidate:${candidate}`,
      refereeId: referrer,
      programmeId: oid(),
      assetCode: 'USDC',
      assetIssuer: 'issuer',
      payerRef: 'private-payer',
      grossAmount: 100,
      feeAmount: 0,
      netAmount: 100,
      status: 'reserved',
      idempotencyKey: oid(),
      retentionUnlocksAt: new Date(),
      expiresAt: new Date(Date.now() + 90 * DAY_MS),
      createdBy: 'finance',
      ...extra,
    } as never);
    return { id: String(doc._id), org, admin, referrer, candidate };
  }
  type Reward = Awaited<ReturnType<typeof reward>>;
  const rewardStatus = async (r: Reward) =>
    (await rewards.findById(r.id))?.status;

  async function reference(extra: Json = {}) {
    const fingerprint = referenceCrypto.recipientFingerprint(
      `${oid()}@example.test`,
    );
    const candidate = oid();
    const expiresAt = new Date(Date.now() + 20 * DAY_MS);
    const doc = await references.create({
      candidateId: candidate,
      purposeType: 'career',
      disclosurePurpose: 'Private purpose',
      requestedClaims: ['Delivery'],
      channel: 'email',
      encryptedContact: 'x',
      activeDedupeKey: oid(),
      recipientFingerprint: fingerprint,
      requestFingerprint: 'x',
      consentVersion: 'v1',
      candidateConsentAt: new Date(),
      status: 'accepted',
      expiresAt,
      ...extra,
    });
    const id = String(doc._id);
    return {
      id,
      candidate,
      intent: referenceCrypto.createIntent(id, fingerprint, expiresAt),
    };
  }

  const filing = (r: Reward, extra: Json = {}): Json => ({
    subjectType: 'referral_reward',
    subjectId: r.id,
    category: 'payment',
    against: 'employer',
    statement: CLAIM,
    evidence: [
      { ref: 'evidence:shared-1', visibility: 'shared' },
      { ref: 'evidence:secret-1', visibility: 'moderator_only' },
    ],
    idempotencyKey: key(),
    ...extra,
  });
  const file = async (r: Reward, extra: Json = {}) =>
    (await call('post', 'disputes', r.referrer, filing(r, extra)).expect(201))
      .body as DisputeViewDto;
  const say = (
    id: string,
    user: string,
    extra: Json = {},
    path = 'statements',
  ) =>
    call('post', `disputes/${id}/${path}`, user, {
      statement: 'Our side of the story',
      idempotencyKey: key(),
      ...extra,
    });
  const decide = async (id: string, extra: Json = {}, moderator = oid()) =>
    call(
      'post',
      `disputes/${id}/decisions`,
      moderator,
      {
        expectedRevision: (await disputes.findById(id))?.revision,
        outcome: 'upheld',
        remedies: ['refund_reward'],
        reasons: REASONS,
        citedEvidence: [],
        ...extra,
      },
      'moderator',
    );
  const endAppealWindow = (id: string) =>
    disputes.updateOne({ _id: id }, { appealUntil: new Date(Date.now() - 1) });

  // ── filing and access ─────────────────────────────────────────────────────

  it('files a dispute, freezes the reward and notifies the other side', async () => {
    const r = await reward();
    const dispute = await file(r);
    expect(dispute).toMatchObject({
      status: 'open',
      awaiting: 'respondent',
      yourSide: 'claimant',
      historyIntact: true,
    });
    expect(await rewardStatus(r)).toBe('disputed');

    const notes = await notifications.find().lean();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      userId: r.admin,
      type: 'career_dispute_response_needed',
      metadata: { disputeId: dispute.id },
    });
    // Nothing private or revealing leaves the dispute record.
    const outward = JSON.stringify([
      notes,
      audit.record.mock.calls,
      events.emit.mock.calls,
    ]);
    const raw = JSON.stringify(await disputes.findById(dispute.id).lean());
    for (const text of [CLAIM, 'private-payer']) {
      expect(outward).not.toContain(text);
      expect(raw).not.toContain(text);
    }
    expect(outward).not.toContain('evidence:');
    expect(JSON.stringify(events.emit.mock.calls)).not.toContain(r.referrer);
    expect(JSON.stringify(events.emit.mock.calls)).not.toContain('payment');
  });

  it('keeps outsiders, other tenants and wrong roles out', async () => {
    const r = await reward();
    const other = await reward();
    await call('post', 'disputes', null, filing(r)).expect(401);
    await call('post', 'disputes', oid(), filing(r)).expect(404);
    await call('post', 'disputes', other.admin, {
      ...filing(r),
      against: 'referrer',
      organizationId: other.org,
    }).expect(404);
    await call('post', 'disputes', other.admin, {
      ...filing(r),
      organizationId: r.org,
    }).expect(403);

    const { id } = await file(r);
    for (const [user, status] of [
      [r.referrer, 200],
      [r.admin, 200],
      [r.candidate, 404], // named on the reward, but not in this dispute
      [other.admin, 404],
    ] as const) {
      await call('get', `disputes/${id}`, user).expect(status);
    }
    await say(id, other.admin).expect(404);
    for (const role of ['student', 'admin', 'tutor']) {
      await call(
        'get',
        `disputes/${id}/moderation`,
        oid(),
        undefined,
        role,
      ).expect(403);
      await call(
        'get',
        'disputes/moderation/queue',
        oid(),
        undefined,
        role,
      ).expect(403);
    }
    const list = async (user: string, query = '') =>
      (await call('get', `disputes${query}`, user).expect(200))
        .body as DisputePageDto;
    expect((await list(r.referrer)).items).toHaveLength(1);
    expect((await list(r.candidate)).items).toHaveLength(0);
    const asOrg = await list(r.admin, `?organizationId=${r.org}`);
    expect(asOrg.items[0].yourSide).toBe('respondent');
    await call('get', `disputes?organizationId=${r.org}`, other.admin).expect(
      403,
    );
  });

  it('validates what can be disputed, by whom and against whom', async () => {
    const r = await reward();
    const post = (extra: Json) =>
      call('post', 'disputes', r.referrer, filing(r, extra));
    for (const extra of [
      { category: 'unknown' },
      { statement: '' },
      { evidence: [{ ref: 'https://x.test/a', visibility: 'shared' }] },
      { surprise: true },
    ]) {
      await post(extra).expect(400);
    }
    for (const extra of [
      { category: 'authorship' }, // not a reward category
      { against: 'referrer' }, // myself
      { against: 'referee' }, // not a party to a reward
    ]) {
      expect(errorOf(await post(extra).expect(422))).toBe(
        'BIZ_CAREER_DISPUTE_NOT_ALLOWED',
      );
    }
    expect(await rewardStatus(r)).toBe('reserved');
  });

  it('accepts every category somewhere', async () => {
    const used = new Set<string>();
    for (const category of [
      'correction',
      'attribution',
      'duplicate',
      'fraud',
      'eligibility',
      'payment',
      'retaliation',
    ]) {
      used.add((await file(await reward(), { category })).category);
    }
    for (const category of ['authorship', 'relationship']) {
      const ref = await reference();
      const res = await call('post', 'referee-disputes', null, {
        referenceIntent: ref.intent,
        category,
        against: 'candidate',
        statement: CLAIM,
        idempotencyKey: key(),
      }).expect(201);
      used.add((res.body as RefereeDisputeDto).dispute.category);
    }
    expect(used.size).toBe(9);
  });

  it('files once under retries and allows one live dispute per item', async () => {
    const r = await reward();
    const body = filing(r);
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        call('post', 'disputes', r.referrer, body),
      ),
    );
    expect(results.map((x) => x.status)).toEqual(Array(6).fill(201));
    expect(await disputes.countDocuments()).toBe(1);
    expect(await notifications.countDocuments()).toBe(1);
    const post = (extra: Json, user = r.referrer) =>
      call('post', 'disputes', user, { ...body, ...extra });
    expect(errorOf(await post({ statement: 'Changed' }).expect(409))).toBe(
      'BIZ_CAREER_DISPUTE_IDEMPOTENCY_CONFLICT',
    );
    expect(
      errorOf(await post({ idempotencyKey: key() }, r.candidate).expect(409)),
    ).toBe('BIZ_CAREER_DISPUTE_SUBJECT_BUSY');
  });

  // ── due process ───────────────────────────────────────────────────────────

  it('waits for the other side before a decision', async () => {
    const r = await reward();
    const { id } = await file(r);
    expect(errorOf((await decide(id)) as never)).toBe(
      'BIZ_CAREER_DISPUTE_RESPONSE_PENDING',
    );
    await say(id, r.referrer).expect(200); // the claimant cannot end the wait
    expect((await decide(id)).status).toBe(422);
    const answered = await say(id, r.admin).expect(200);
    expect((answered.body as DisputeViewDto).awaiting).toBeNull();
    expect((await decide(id)).status).toBe(200);
  });

  it('decides after a missed deadline only if notice was delivered', async () => {
    const r = await reward();
    await members.deleteMany({ organizationId: r.org }); // nobody to notify
    const { id } = await file(r);
    await disputes.updateOne({ _id: id }, { responseDueAt: new Date(0) });
    expect((await decide(id)).status).toBe(422);
    await members.create({
      organizationId: r.org,
      userId: r.admin,
      role: 'owner',
    });
    await service.runLifecycleJobs();
    expect(await notifications.countDocuments({ userId: r.admin })).toBe(1);
    expect((await decide(id)).status).toBe(200);
  });

  it('hides restricted evidence and forbids relying on it', async () => {
    const r = await reward();
    const { id } = await file(r);
    const seen = (await call('get', `disputes/${id}`, r.admin).expect(200))
      .body as DisputeViewDto;
    expect(JSON.stringify(seen)).not.toContain('secret-1');
    expect(seen.statements[0]).toMatchObject({
      text: CLAIM,
      withheldEvidence: 1,
    });
    const mod = (
      await call(
        'get',
        `disputes/${id}/moderation`,
        oid(),
        undefined,
        'moderator',
      )
    ).body as DisputeViewDto;
    expect(JSON.stringify(mod)).toContain('secret-1');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'career_dispute.read' }),
    );

    await say(id, r.admin).expect(200);
    const res = await decide(id, { citedEvidence: ['evidence:secret-1'] });
    expect(errorOf(res)).toBe('BIZ_CAREER_DISPUTE_EVIDENCE_NOT_SHARED');
    expect(
      (await decide(id, { citedEvidence: ['evidence:shared-1'] })).status,
    ).toBe(200);
  });

  it('only lets uninvolved moderators decide, on the latest version', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    for (const involved of [r.referrer, r.candidate, r.admin]) {
      expect((await decide(id, {}, involved)).status).toBe(403);
    }
    expect(errorOf(await decide(id, { expectedRevision: 1 }))).toBe(
      'BIZ_CAREER_DISPUTE_CHANGED',
    );
    for (const extra of [
      { outcome: 'dismissed' },
      { remedies: [] },
      { remedies: ['cancel_reference'] },
      { remedies: ['refund_reward', 'release_reward'] },
    ]) {
      expect(errorOf(await decide(id, extra))).toBe(
        'VAL_CAREER_DISPUTE_INVALID',
      );
    }
  });

  // ── decisions, appeals, remedies ──────────────────────────────────────────

  it('applies the remedy once, and only after the appeal window', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    await decide(id);
    expect(await rewardStatus(r)).toBe('disputed');
    await service.runLifecycleJobs();
    expect(await rewardStatus(r)).toBe('disputed');

    await endAppealWindow(id);
    events.emit.mockClear();
    await Promise.all(
      Array.from({ length: 4 }, () => service.runLifecycleJobs()),
    );
    expect(await rewardStatus(r)).toBe('refunded');
    const refunds = events.emit.mock.calls.filter(
      ([name]) => name === 'career.referral_reward.refunded',
    );
    expect(refunds).toHaveLength(1);
    const done = (await call('get', `disputes/${id}`, r.referrer).expect(200))
      .body as DisputeViewDto;
    expect(done).toMatchObject({
      status: 'final',
      remedyResults: [{ remedy: 'refund_reward', applied: true }],
      historyIntact: true,
    });
    expect(done.history.map((h) => h.action)).toEqual([
      'filed',
      'statement_added',
      'decided',
      'appeal_window_ended',
      'concluded',
    ]);
    // The same claim cannot be tried again.
    const again = await call('post', 'disputes', r.referrer, filing(r));
    expect(errorOf(again)).toBe('BIZ_CAREER_DISPUTE_ALREADY_FILED');
  });

  it('records one decision when moderators race', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => decide(id)),
    );
    expect(results.filter((x) => x.status === 200)).toHaveLength(1);

    const moderator = oid();
    const r2 = await reward();
    const second = await file(r2);
    await say(second.id, r2.admin).expect(200);
    const same = { expectedRevision: 2 };
    const retried = await Promise.all(
      Array.from({ length: 4 }, () => decide(second.id, same, moderator)),
    );
    expect(retried.map((x) => x.status)).toEqual([200, 200, 200, 200]);
    expect((await disputes.findById(second.id))?.decisions).toHaveLength(1);
  });

  it('gives one appeal, heard by a different moderator', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    await say(id, r.admin, {}, 'appeal').expect(422); // nothing decided yet
    const first = oid();
    await decide(id, {}, first);
    const appealed = await say(id, r.referrer, {}, 'appeal').expect(200);
    expect(appealed.body).toMatchObject({
      status: 'appealed',
      awaiting: 'respondent',
    });
    await say(id, r.admin, {}, 'appeal').expect(422);
    const second = oid();
    const overturn = { remedies: ['release_reward'] };
    expect((await decide(id, overturn, second)).status).toBe(422); // unanswered
    await say(id, r.admin).expect(200);
    expect((await decide(id, overturn, first)).status).toBe(403);
    const final = (await decide(id, overturn, second)).body as DisputeViewDto;
    expect(final.status).toBe('final');
    // The replaced decision stays on record.
    expect(final.decisions.map((d) => [d.appeal, d.remedies])).toEqual([
      [false, ['refund_reward']],
      [true, ['release_reward']],
    ]);
    expect(await rewardStatus(r)).toBe('reserved');
    expect(JSON.stringify(final)).not.toContain(first);
    await say(id, r.referrer, {}, 'appeal').expect(422);
  });

  it('refuses a late appeal', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    await decide(id);
    await endAppealWindow(id);
    await say(id, r.admin, {}, 'appeal').expect(422);
  });

  it('releases the reward on withdrawal or dismissal and restores its time', async () => {
    const r = await reward();
    const { id } = await file(r);
    await call('post', `disputes/${id}/withdraw`, r.admin).expect(403);
    await call('post', `disputes/${id}/withdraw`, r.referrer).expect(200);
    await call('post', `disputes/${id}/withdraw`, r.referrer).expect(200);
    expect(await rewardStatus(r)).toBe('reserved');

    const again = await file(r); // a withdrawn claim may be filed again
    const before = (await rewards.findById(r.id))!.expiresAt.getTime();
    await rewards.updateOne(
      { _id: r.id },
      { 'activeDispute.openedAt': new Date(Date.now() - 5 * DAY_MS) },
    );
    await say(again.id, r.admin).expect(200);
    await decide(again.id, { outcome: 'dismissed', remedies: [] });
    await endAppealWindow(again.id);
    await service.runLifecycleJobs();
    const after = await rewards.findById(r.id);
    expect(after?.status).toBe('reserved');
    expect(after!.expiresAt.getTime() - before).toBeGreaterThanOrEqual(
      5 * DAY_MS,
    );
  });

  it('reports a remedy that could no longer be applied', async () => {
    const r = await reward({ status: 'settled' });
    const { id } = await file(r);
    expect(await rewardStatus(r)).toBe('settled');
    await say(id, r.admin).expect(200);
    await decide(id, { remedies: ['record_correction', 'refund_reward'] });
    await endAppealWindow(id);
    await service.runLifecycleJobs();
    expect(await rewardStatus(r)).toBe('settled');
    const done = (await call('get', `disputes/${id}`, r.referrer))
      .body as DisputeViewDto;
    expect(done.remedyResults).toEqual([
      { remedy: 'record_correction', applied: true },
      { remedy: 'refund_reward', applied: false },
    ]);
  });

  // ── referees ──────────────────────────────────────────────────────────────

  it('lets a referee contest authorship through signed links', async () => {
    const ref = await reference();
    const body = {
      referenceIntent: ref.intent,
      category: 'authorship',
      against: 'candidate',
      statement: CLAIM,
      idempotencyKey: key(),
    };
    const filed = (
      await call('post', 'referee-disputes', null, body).expect(201)
    ).body as RefereeDisputeDto;
    const retry = (
      await call('post', 'referee-disputes', null, body).expect(201)
    ).body as RefereeDisputeDto;
    expect(retry.partyIntent).toBe(filed.partyIntent);
    const { id } = filed.dispute;
    const { partyIntent } = filed;

    await call('post', 'referee-disputes/view', null, { partyIntent }).expect(
      200,
    );
    // Links are not interchangeable, and tampering is refused.
    for (const forged of [ref.intent, `${partyIntent.slice(0, -2)}zz`]) {
      await call('post', 'referee-disputes/view', null, {
        partyIntent: forged,
      }).expect(404);
    }
    await call('post', 'referee-disputes', null, {
      ...body,
      referenceIntent: partyIntent,
    }).expect(404);

    await say(id, ref.candidate).expect(200);
    await call('post', 'referee-disputes/statements', null, {
      partyIntent,
      statement: 'More detail',
      idempotencyKey: key(),
    }).expect(200);
    await decide(id, { remedies: ['cancel_reference'] });
    await endAppealWindow(id);
    await service.runLifecycleJobs();
    expect((await references.findById(ref.id))?.status).toBe('cancelled');
  });

  it('will not open a dispute against someone it cannot notify', async () => {
    const ref = await reference();
    const res = await call('post', 'disputes', ref.candidate, {
      subjectType: 'professional_reference',
      subjectId: ref.id,
      category: 'correction',
      against: 'referee',
      statement: CLAIM,
      idempotencyKey: key(),
    }).expect(422);
    expect(errorOf(res)).toBe('BIZ_CAREER_DISPUTE_NOT_ALLOWED');
  });

  // ── integrity, recovery, retention ────────────────────────────────────────

  it('detects decisions, statements or history altered in the database', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    await decide(id);
    const intact = async () =>
      (
        (await call('get', `disputes/${id}`, r.referrer).expect(200))
          .body as DisputeViewDto
      ).historyIntact;
    expect(await intact()).toBe(true);
    for (const [path, value] of [
      ['decisions.0.outcome', 'dismissed'],
      ['statements.0.side', 'respondent'],
      ['statements.0.evidence.1.visibility', 'moderator_only'],
      ['history.1.actor', 'moderator'],
      ['status', 'final'],
    ]) {
      const original = await disputes.findById(id).lean();
      await disputes.updateOne({ _id: id }, { $set: { [path]: value } });
      expect(await intact()).toBe(false);
      await disputes.collection.replaceOne(
        { _id: new Types.ObjectId(id) },
        original as never,
      );
    }
    expect(await intact()).toBe(true);
  });

  it('finishes holds, remedies and events after a failure', async () => {
    const r = await reward();
    jest
      .spyOn(rewardService, 'holdForDispute')
      .mockRejectedValueOnce(new Error('down'));
    events.emit.mockImplementationOnce(() => {
      throw new Error('listener down');
    });
    const { id } = await file(r);
    expect(await rewardStatus(r)).toBe('reserved');
    await service.runLifecycleJobs();
    expect(await rewardStatus(r)).toBe('disputed');
    expect(events.emit).toHaveBeenLastCalledWith(
      'career.dispute.status_changed',
      expect.objectContaining({ eventId: `${id}:1` }),
    );

    jest
      .spyOn(rewardService, 'concludeDispute')
      .mockRejectedValueOnce(new Error('down'));
    await call('post', `disputes/${id}/withdraw`, r.referrer).expect(200);
    expect(await rewardStatus(r)).toBe('disputed');
    await service.runLifecycleJobs();
    expect(await rewardStatus(r)).toBe('reserved');
    const before = events.emit.mock.calls.length;
    await service.runLifecycleJobs();
    expect(events.emit.mock.calls).toHaveLength(before);
  });

  it('erases private text after retention but keeps a verifiable record', async () => {
    const r = await reward();
    const { id } = await file(r);
    await say(id, r.admin).expect(200);
    await decide(id);
    await endAppealWindow(id);
    await service.runLifecycleJobs();
    const later = new Date(Date.now() + 731 * DAY_MS);
    expect((await service.runLifecycleJobs(later)).purged).toBe(1);
    const view = (await call('get', `disputes/${id}`, r.referrer).expect(200))
      .body as DisputeViewDto;
    expect(view.statements.map((s) => s.text)).toEqual([null, null]);
    expect(view.decisions[0]).toMatchObject({
      reasons: null,
      outcome: 'upheld',
    });
    expect(view.historyIntact).toBe(true);
    expect(JSON.stringify(await disputes.findById(id).lean())).not.toContain(
      'evidence:',
    );
  });

  it('replays statements by key and caps them', async () => {
    const r = await reward();
    const { id } = await file(r);
    const idempotencyKey = key();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => say(id, r.admin, { idempotencyKey })),
    );
    expect(results.map((x) => x.status)).toEqual([200, 200, 200, 200]);
    expect((await disputes.findById(id))?.statements).toHaveLength(2);
    await say(id, r.admin, { idempotencyKey, statement: 'Other' }).expect(409);
    for (let i = 0; i < 9; i++) await say(id, r.admin).expect(200);
    await say(id, r.admin).expect(422);
  });
});
