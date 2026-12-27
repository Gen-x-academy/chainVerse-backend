import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import {
  EmployerProfile,
  EmployerProfileSchema,
} from '../career-employer/schemas/employer-profile.schema';
import {
  ReferralRewardProgramme,
  ReferralRewardProgrammeSchema,
} from '../career-referral/schemas/referral-reward-programme.schema';
import { CareerReferenceCryptoService } from '../career/services/career-reference-crypto.service';
import { AuditService } from '../common/audit/audit.service';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from '../organization-member/schemas/organization-member.schema';
import { SessionService } from '../session/session.service';
import {
  EmployerReferral,
  EmployerReferralSchema,
} from './employer-referral.schema';
import { EmployerReferralService } from './employer-referral.service';
import { ReferralInviteService } from './referral-invite.service';
import {
  EmployerReferralAdminController,
  EmployerReferralController,
} from './referral-program.controller';
import { DAY_MS } from './referral-program.domain';
import type {
  CreatedReferralDto,
  ProgramAdminDto,
  PublishedProgramDto,
  ReferralPageDto,
  ReferralViewDto,
} from './referral-program.dto';
import {
  ReferralProgram,
  ReferralProgramSchema,
} from './referral-program.schema';
import { ReferralProgramService } from './referral-program.service';

const JWT_SECRET = 'referral-integration-secret-at-least-32-c';
const TERMS = 'Refer people you know. Rewards follow the published conditions.';
const oid = () => new Types.ObjectId().toString();
const key = () => `key-${oid()}`;
type Json = Record<string, unknown>;

describe('Employer referral programs (HTTP + MongoDB)', () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let baseUrl: string;
  let jwt: JwtService;
  let service: EmployerReferralService;
  let referenceCrypto: CareerReferenceCryptoService;
  let programs: Model<ReferralProgram>;
  let referrals: Model<EmployerReferral>;
  let employers: Model<EmployerProfile>;
  let members: Model<OrganizationMember>;
  let rewards: Model<ReferralRewardProgramme>;
  const audit = { record: jest.fn() };
  const events = { emit: jest.fn() };
  const config: Record<string, string> = {
    jwtSecret: JWT_SECRET,
    'careerReference.intentSecret': 'x'.repeat(40),
  };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret: JWT_SECRET }),
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: ReferralProgram.name, schema: ReferralProgramSchema },
          { name: EmployerReferral.name, schema: EmployerReferralSchema },
          { name: EmployerProfile.name, schema: EmployerProfileSchema },
          { name: OrganizationMember.name, schema: OrganizationMemberSchema },
          {
            name: ReferralRewardProgramme.name,
            schema: ReferralRewardProgrammeSchema,
          },
        ]),
      ],
      controllers: [
        EmployerReferralAdminController,
        EmployerReferralController,
      ],
      providers: [
        ReferralProgramService,
        EmployerReferralService,
        ReferralInviteService,
        CareerReferenceCryptoService,
        { provide: AuditService, useValue: audit },
        { provide: EventEmitter2, useValue: events },
        {
          provide: ConfigService,
          useValue: { get: (name: string) => config[name] },
        },
        { provide: SessionService, useValue: {} },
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
    service = moduleRef.get(EmployerReferralService);
    referenceCrypto = moduleRef.get(CareerReferenceCryptoService);
    programs = moduleRef.get(getModelToken(ReferralProgram.name));
    referrals = moduleRef.get(getModelToken(EmployerReferral.name));
    employers = moduleRef.get(getModelToken(EmployerProfile.name));
    members = moduleRef.get(getModelToken(OrganizationMember.name));
    rewards = moduleRef.get(getModelToken(ReferralRewardProgramme.name));
    await Promise.all([programs.syncIndexes(), referrals.syncIndexes()]);
  }, 60_000);

  beforeEach(async () => {
    await Promise.all(
      [programs, referrals, employers, members, rewards].map((model) =>
        (model as Model<unknown>).deleteMany({}),
      ),
    );
    audit.record.mockReset().mockResolvedValue(null);
    events.emit.mockReset();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  // ── helpers ───────────────────────────────────────────────────────────────

  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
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

  const terms = (extra: Json = {}): Json => ({
    name: 'Engineering referrals',
    termsText: TERMS,
    eligibleRoles: [
      { opportunityId: 'role-1', opportunityVersion: 1, title: 'Engineer' },
    ],
    referrerRules: { audience: 'anyone', maxOpenPerReferrer: 3 },
    attributionWindowDays: 30,
    duplicateHandling: 'first_accepted',
    reward: { milestone: 'placement_started', retentionDays: 0, amount: 0 },
    maxReferrals: 10,
    exclusions: {
      organizationRoles: ['owner'],
      conflicts: ['paid_recruiter'],
      candidateCooldownDays: 0,
    },
    ...extra,
  });

  async function employer(extra: Json = {}) {
    const org = oid();
    const admin = oid();
    const profile = await employers.create({
      organizationId: org,
      name: 'Acme',
      status: 'active',
      activeOpportunityIds: ['role-1', 'role-2'],
      verificationBadges: [{ type: 'domain', status: 'verified' }],
      ...extra,
    });
    await members.create({ organizationId: org, userId: admin, role: 'admin' });
    return { org, admin, profileId: profile._id.toString() };
  }

  async function published(
    extra: Json = {},
    emp?: { org: string; admin: string },
  ) {
    const { org, admin } = emp ?? (await employer());
    const base = `organizations/${org}/referral-programs`;
    const created = await call('post', base, admin, {
      ...terms(extra),
      idempotencyKey: key(),
    }).expect(201);
    const { programId } = created.body as ProgramAdminDto;
    const res = await call('post', `${base}/${programId}/publish`, admin, {
      expectedRevision: 1,
    }).expect(200);
    const program = res.body as ProgramAdminDto;
    return { org, admin, base, programId, digest: program.versions[0].digest };
  }
  type Program = Awaited<ReturnType<typeof published>>;

  const refer = (p: Program, referrer: string, extra: Json = {}) =>
    call('post', `referral-programs/${p.programId}/referrals`, referrer, {
      opportunityId: 'role-1',
      programDigest: p.digest,
      conflicts: [],
      idempotencyKey: key(),
      ...extra,
    });
  const invite = async (p: Program, referrer = oid(), extra: Json = {}) =>
    (await refer(p, referrer, extra).expect(201)).body as CreatedReferralDto;
  const accept = (
    p: Program,
    created: CreatedReferralDto,
    candidate: string,
    extra: Json = {},
  ) =>
    call('post', 'employer-referrals/invites/accept', candidate, {
      invite: created.invite,
      programDigest: p.digest,
      consent: true,
      discloseToEmployer: true,
      conflicts: [],
      ...extra,
    });
  const attribute = (
    p: Program,
    id: string,
    placementId: string,
    user = p.admin,
  ) =>
    call(
      'post',
      `organizations/${p.org}/employer-referrals/${id}/attribute`,
      user,
      { milestone: 'placement_started', placementId },
    );
  const slotCount = async (p: Program) =>
    (await programs.findById(p.programId).select('+slots'))?.slots.length;

  // ── programs ──────────────────────────────────────────────────────────────

  it('lets only verified employers and their admins run programs', async () => {
    const body = () => ({ ...terms(), idempotencyKey: key() });
    for (const extra of [
      { status: 'suspended' },
      { verificationBadges: [] },
      { verificationBadges: [{ type: 'payment', status: 'verified' }] },
      {
        verificationBadges: [
          { type: 'domain', status: 'verified', expiresAt: new Date(0) },
        ],
      },
    ]) {
      const e = await employer(extra);
      const res = await call(
        'post',
        `organizations/${e.org}/referral-programs`,
        e.admin,
        body(),
      ).expect(422);
      expect(errorOf(res)).toBe('BIZ_EMPLOYER_REFERRAL_EMPLOYER_NOT_VERIFIED');
    }
    const [a, b] = [await published(), await published()];
    await call('post', a.base, null, body()).expect(401);
    await call('post', a.base, b.admin, body()).expect(403);
    await call('post', a.base, oid(), body(), 'admin').expect(403);
    // Another tenant's program id under my own organization.
    await call('get', `${b.base}/${a.programId}`, b.admin).expect(404);
  });

  it('publishes immutable versions and rejects stale edits', async () => {
    const p = await published();
    const path = `${p.base}/${p.programId}`;
    // Retry of the first publish does not create a second version.
    await call('post', `${path}/publish`, p.admin, {
      expectedRevision: 1,
    }).expect(200);
    await call('put', `${path}/draft`, p.admin, {
      ...terms({ name: 'Renamed program' }),
      expectedRevision: 1,
    }).expect(409);
    await call('put', `${path}/draft`, p.admin, {
      ...terms({ name: 'Renamed program' }),
      expectedRevision: 2,
    }).expect(200);
    const live = async () =>
      (await call('get', `referral-programs/${p.programId}`, oid()))
        .body as PublishedProgramDto;
    expect((await live()).digest).toBe(p.digest); // draft is not live

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        call('post', `${path}/publish`, p.admin, { expectedRevision: 3 }),
      ),
    );
    expect(results.some((r) => r.status === 200)).toBe(true);
    const admin = (await call('get', path, p.admin)).body as ProgramAdminDto;
    expect(admin.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(admin.versions[0].digest).toBe(p.digest);
    expect((admin.versions[0].terms as Json).name).toBe(
      'Engineering referrals',
    );
    expect((await live()).version).toBe(2);
  });

  it('validates terms, roles and role versions', async () => {
    const e = await employer();
    const base = `organizations/${e.org}/referral-programs`;
    for (const extra of [
      { eligibleRoles: [] },
      { attributionWindowDays: 0 },
      { maxReferrals: 0 },
      { reward: undefined },
      {
        reward: { milestone: 'placement_started', retentionDays: 0, amount: 5 },
      },
      {
        reward: {
          milestone: 'retention_completed',
          retentionDays: 0,
          amount: 0,
        },
      },
      { surprise: true },
    ]) {
      await call('post', base, e.admin, {
        ...terms(extra),
        idempotencyKey: key(),
      }).expect(400);
    }
    const p = await published({}, e);
    const path = `${p.base}/${p.programId}`;
    for (const role of [
      { opportunityId: 'closed', opportunityVersion: 1, title: 'Gone' },
      { opportunityId: 'role-1', opportunityVersion: 1, title: 'Changed' },
    ]) {
      const { revision } = (await call('get', path, p.admin))
        .body as ProgramAdminDto;
      await call('put', `${path}/draft`, p.admin, {
        ...terms({ eligibleRoles: [role] }),
        expectedRevision: revision,
      }).expect(200);
      const res = await call('post', `${path}/publish`, p.admin, {
        expectedRevision: revision + 1,
      }).expect(400);
      expect(errorOf(res)).toBe('VAL_EMPLOYER_REFERRAL_TERMS_INVALID');
    }
  });

  it('creates once per idempotency key', async () => {
    const e = await employer();
    const base = `organizations/${e.org}/referral-programs`;
    const body = { ...terms(), idempotencyKey: key() };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => call('post', base, e.admin, body)),
    );
    expect(
      new Set(results.map((r) => (r.body as ProgramAdminDto).programId)).size,
    ).toBe(1);
    const res = await call('post', base, e.admin, {
      ...body,
      name: 'Different',
    }).expect(409);
    expect(errorOf(res)).toBe('BIZ_EMPLOYER_REFERRAL_IDEMPOTENCY_CONFLICT');
  });

  it('publishes a paid reward only when a matching programme funds it', async () => {
    const e = await employer();
    const base = `organizations/${e.org}/referral-programs`;
    const created = await call('post', base, e.admin, {
      ...terms({
        reward: {
          milestone: 'retention_completed',
          retentionDays: 90,
          amount: 500,
          assetCode: 'USDC',
        },
      }),
      idempotencyKey: key(),
    }).expect(201);
    const { programId } = created.body as ProgramAdminDto;
    const publish = () =>
      call('post', `${base}/${programId}/publish`, e.admin, {
        expectedRevision: 1,
      });
    expect(errorOf(await publish().expect(422))).toBe(
      'BIZ_EMPLOYER_REFERRAL_REWARD_NOT_FUNDED',
    );
    const programme = await rewards.create({
      tenantId: e.org,
      employerId: `employer:${e.profileId}`,
      assetCode: 'USDC',
      assetIssuer: 'issuer',
      maxRewardAmount: 400,
      feeRate: 0,
      retentionDays: 90,
      expiryDays: 200,
      challengeWindowHours: 0,
      roundingMode: 'floor',
      payerRef: 'private-payer',
      version: 1,
      createdBy: 'finance',
    } as never);
    await publish().expect(422); // above the funded maximum
    await rewards.updateOne({ _id: programme._id }, { maxRewardAmount: 500 });
    const res = await publish().expect(200);
    expect(JSON.stringify(res.body)).not.toContain('private-payer');
  });

  // ── referring ─────────────────────────────────────────────────────────────

  it('binds a referral to the exact program and role versions', async () => {
    const p = await published();
    const created = await invite(p);
    const path = `${p.base}/${p.programId}`;
    await call('put', `${path}/draft`, p.admin, {
      ...terms({
        attributionWindowDays: 1,
        eligibleRoles: [
          { opportunityId: 'role-1', opportunityVersion: 2, title: 'Staff' },
        ],
      }),
      expectedRevision: 2,
    }).expect(200);
    await call('post', `${path}/publish`, p.admin, {
      expectedRevision: 3,
    }).expect(200);

    const candidate = oid();
    const preview = await call(
      'post',
      'employer-referrals/invites/inspect',
      candidate,
      { invite: created.invite },
    ).expect(200);
    expect((preview.body as Json).program).toMatchObject({
      version: 1,
      digest: p.digest,
    });
    const accepted = (await accept(p, created, candidate).expect(200))
      .body as ReferralViewDto;
    expect(accepted).toMatchObject({
      programVersion: 1,
      opportunityVersion: 1,
    });
    const window = +new Date(accepted.attributionExpiresAt!) - Date.now();
    expect(window).toBeGreaterThan(29 * DAY_MS); // v1 terms, not v2
    // New referrals must be made against the current version.
    expect(errorOf(await refer(p, oid()).expect(409))).toBe(
      'BIZ_EMPLOYER_REFERRAL_STALE_REVISION',
    );
  });

  it('applies referrer rules, exclusions and conflict disclosure', async () => {
    const p = await published();
    const join = async (role: string) => {
      const userId = oid();
      await members.create({ organizationId: p.org, userId, role });
      return userId;
    };
    const staff = await join('member');
    expect(errorOf(await refer(p, staff).expect(422))).toBe(
      'BIZ_EMPLOYER_REFERRAL_UNDISCLOSED_CONFLICT',
    );
    await refer(p, staff, { conflicts: ['employer_staff'] }).expect(201);
    for (const [user, conflicts] of [
      [await join('owner'), ['employer_staff']],
      [oid(), ['paid_recruiter']],
    ] as const) {
      expect(errorOf(await refer(p, user, { conflicts }).expect(422))).toBe(
        'BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE',
      );
    }
    await refer(p, oid(), { opportunityId: 'role-2' }).expect(422);
    for (const role of ['admin', 'moderator', 'librarian']) {
      await call(
        'post',
        `referral-programs/${p.programId}/referrals`,
        oid(),
        {
          opportunityId: 'role-1',
          programDigest: p.digest,
          conflicts: [],
          idempotencyKey: key(),
        },
        role,
      ).expect(403);
    }

    const internal = await published({
      referrerRules: {
        audience: 'organization_members',
        maxOpenPerReferrer: 1,
      },
    });
    await refer(internal, oid()).expect(422);
  });

  it('caps open referrals per referrer and replays retries', async () => {
    const p = await published();
    const referrer = oid();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => refer(p, referrer)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(errorOf(results.find((r) => r.status === 422) ?? { body: {} })).toBe(
      'BIZ_EMPLOYER_REFERRAL_CAP_REACHED',
    );

    const idempotencyKey = key();
    const same = await Promise.all(
      Array.from({ length: 5 }, () => invite(p, 'retrier', { idempotencyKey })),
    );
    expect(new Set(same.map((r) => r.invite)).size).toBe(1);
    await refer(p, 'retrier', {
      idempotencyKey,
      conflicts: ['reporting_line'],
    }).expect(409);

    // Cancelling frees a place.
    const { referral } = results.find((r) => r.status === 201)!
      .body as CreatedReferralDto;
    await call(
      'post',
      `employer-referrals/${referral.id}/cancel`,
      referrer,
    ).expect(200);
    await refer(p, referrer).expect(201);
  });

  // ── candidate consent ─────────────────────────────────────────────────────

  it('rejects self-referral, forged invites and employer staff', async () => {
    const p = await published();
    const referrer = oid();
    const created = await invite(p, referrer);
    expect(errorOf(await accept(p, created, referrer).expect(422))).toBe(
      'BIZ_EMPLOYER_REFERRAL_SELF_REFERRAL',
    );
    const crossDomain = referenceCrypto.createIntent(
      created.referral.id,
      referenceCrypto.recipientFingerprint('a@example.test'),
      new Date(Date.now() + DAY_MS),
    );
    for (const forged of [`${created.invite.slice(0, -3)}abc`, crossDomain]) {
      await accept(p, { ...created, invite: forged }, oid()).expect(404);
    }
    await accept(p, created, p.admin).expect(422);
    await accept(p, created, oid(), { consent: false }).expect(400);
    await accept(p, created, oid(), { programDigest: 'a'.repeat(64) }).expect(
      409,
    );
    await accept(p, created, oid()).expect(200);
  });

  it('ends a referral when the candidate reveals a hidden conflict', async () => {
    const p = await published();
    const created = await invite(p);
    const candidate = oid();
    expect(
      errorOf(
        await accept(p, created, candidate, {
          conflicts: ['family_or_household'],
        }).expect(422),
      ),
    ).toBe('BIZ_EMPLOYER_REFERRAL_UNDISCLOSED_CONFLICT');
    // Changing the answer does not get it through.
    await accept(p, created, candidate).expect(422);
    expect((await referrals.findById(created.referral.id))?.status).toBe(
      'rejected',
    );

    const open = await invite(p, oid(), { conflicts: ['family_or_household'] });
    await accept(p, open, candidate, {
      conflicts: ['family_or_household'],
    }).expect(200);
  });

  it('gives a contested invite to exactly one candidate', async () => {
    const p = await published();
    const created = await invite(p);
    const candidates = Array.from({ length: 6 }, oid);
    const results = await Promise.all(
      candidates.map((c) => accept(p, created, c)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await slotCount(p)).toBe(1);

    const winner = candidates[results.findIndex((r) => r.status === 200)];
    events.emit.mockClear();
    await accept(p, created, winner).expect(200); // retry
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('holds the program cap under concurrent acceptance', async () => {
    const p = await published({ maxReferrals: 2 });
    const created = await Promise.all(
      Array.from({ length: 6 }, () => invite(p)),
    );
    const results = await Promise.all(created.map((c) => accept(p, c, oid())));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(
      results.filter((r) => errorOf(r) === 'BIZ_EMPLOYER_REFERRAL_CAP_REACHED'),
    ).toHaveLength(4);
    expect(await slotCount(p)).toBe(2);
  });

  it('keeps one referral per candidate and role under either policy', async () => {
    for (const duplicateHandling of ['first_accepted', 'latest_accepted']) {
      const p = await published({ duplicateHandling });
      const candidate = oid();
      const [a, b] = [await invite(p), await invite(p)];
      await accept(p, a, candidate).expect(200);
      const latest = duplicateHandling === 'latest_accepted';
      await accept(p, b, candidate).expect(latest ? 200 : 409);
      const statusOf = async (c: CreatedReferralDto) =>
        (await referrals.findById(c.referral.id))?.status;
      expect(await statusOf(a)).toBe(latest ? 'superseded' : 'accepted');
      expect(await statusOf(b)).toBe(latest ? 'accepted' : 'invited');
      expect(await slotCount(p)).toBe(1);
    }
    const p = await published();
    const candidate = oid();
    const many = await Promise.all(Array.from({ length: 5 }, () => invite(p)));
    const results = await Promise.all(many.map((c) => accept(p, c, candidate)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await slotCount(p)).toBe(1);
  });

  it('shows people to the employer only while the candidate agrees', async () => {
    const p = await published();
    const referrer = oid();
    const candidate = oid();
    const created = await invite(p, referrer);
    await accept(p, created, candidate, { discloseToEmployer: false }).expect(
      200,
    );
    const seen = async () =>
      JSON.stringify(
        (
          await call(
            'get',
            `organizations/${p.org}/employer-referrals`,
            p.admin,
          ).expect(200)
        ).body,
      );
    const disclose = (value: boolean, user = candidate) =>
      call(
        'patch',
        `employer-referrals/${created.referral.id}/disclosure`,
        user,
        {
          discloseToEmployer: value,
        },
      );

    expect(await seen()).not.toContain(candidate);
    expect(await seen()).not.toContain(referrer);
    const blocked = await attribute(p, created.referral.id, 'placement-1');
    expect(errorOf(blocked)).toBe('BIZ_EMPLOYER_REFERRAL_DISCLOSURE_REQUIRED');
    await disclose(true, referrer).expect(404);
    await disclose(true).expect(200);
    expect(await seen()).toContain(candidate);
    await disclose(false).expect(200);
    expect(await seen()).not.toContain(candidate);

    // The referrer never learns who accepted; events name no one.
    const sent = await call('get', 'employer-referrals/sent', referrer);
    expect(JSON.stringify(sent.body)).not.toContain(candidate);
    const emitted = JSON.stringify(events.emit.mock.calls);
    expect(emitted).not.toContain(candidate);
    expect(emitted).not.toContain(referrer);
    const other = await published();
    await call(
      'get',
      `organizations/${p.org}/employer-referrals`,
      other.admin,
    ).expect(403);
  });

  // ── attribution ───────────────────────────────────────────────────────────

  it('credits each referral and placement once', async () => {
    const p = await published();
    const [a, b] = [await invite(p), await invite(p)];
    const candidate = oid();
    await accept(p, a, candidate).expect(200);
    await accept(p, b, oid()).expect(200);
    const other = await published();
    await attribute(p, a.referral.id, 'pl-1', other.admin).expect(403);
    await attribute(other, a.referral.id, 'pl-1').expect(404);

    events.emit.mockClear();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => attribute(p, a.referral.id, 'pl-1')),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(events.emit).toHaveBeenCalledTimes(1);
    await attribute(p, a.referral.id, 'pl-2').expect(422);
    expect(errorOf(await attribute(p, b.referral.id, 'pl-1').expect(409))).toBe(
      'BIZ_EMPLOYER_REFERRAL_DUPLICATE',
    );
    await call(
      'post',
      `employer-referrals/${a.referral.id}/withdraw`,
      candidate,
    ).expect(422);
  });

  it('stops anyone crediting their own referral', async () => {
    const p = await published();
    const created = await invite(p, p.admin, { conflicts: ['employer_staff'] });
    await accept(p, created, oid()).expect(200);
    await attribute(p, created.referral.id, 'pl-1').expect(403);
  });

  it('enforces the attribution window and cooldown', async () => {
    const p = await published({
      exclusions: {
        organizationRoles: [],
        conflicts: [],
        candidateCooldownDays: 100,
      },
      eligibleRoles: [
        { opportunityId: 'role-1', opportunityVersion: 1, title: 'Engineer' },
        { opportunityId: 'role-2', opportunityVersion: 1, title: 'Designer' },
      ],
    });
    const late = await invite(p);
    await accept(p, late, oid()).expect(200);
    await referrals.updateOne(
      { _id: late.referral.id },
      { attributionExpiresAt: new Date(Date.now() - 1) },
    );
    await attribute(p, late.referral.id, 'pl-1').expect(422);

    const hired = oid();
    const first = await invite(p);
    await accept(p, first, hired).expect(200);
    await attribute(p, first.referral.id, 'pl-2').expect(200);
    const again = await invite(p, oid(), { opportunityId: 'role-2' });
    expect(errorOf(await accept(p, again, hired).expect(422))).toBe(
      'BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE',
    );
  });

  // ── moderation, jobs, recovery ────────────────────────────────────────────

  it('lets independent moderators suspend programs and reject referrals', async () => {
    const p = await published();
    const created = await invite(p);
    const mod = oid();
    const act = (action: string, user = mod, role = 'moderator') =>
      call(
        'post',
        `referral-programs/${p.programId}/moderation`,
        user,
        { action },
        role,
      );
    await act('suspend', oid(), 'student').expect(403);
    await act('suspend', oid(), 'admin').expect(403);
    await act('suspend', p.admin).expect(403); // own employer
    await act('suspend').expect(200);
    await accept(p, created, oid()).expect(404);
    await call('get', `referral-programs/${p.programId}`, oid()).expect(404);
    await call('post', `${p.base}/${p.programId}/status`, p.admin, {
      action: 'resume',
      expectedRevision: 3,
    }).expect(422);
    await act('reinstate').expect(200);
    await call('post', `${p.base}/${p.programId}/status`, p.admin, {
      action: 'resume',
      expectedRevision: 4,
    }).expect(200);
    await accept(p, created, oid()).expect(200);

    const reject = (user: string, role: string) =>
      call(
        'post',
        `employer-referrals/${created.referral.id}/moderation`,
        user,
        { reason: 'fraud_confirmed' },
        role,
      );
    await reject(oid(), 'student').expect(403);
    const res = await reject(mod, 'moderator').expect(200);
    const history = (res.body as ReferralViewDto).history ?? [];
    expect(history.map((h) => h.to)).toEqual([
      'invited',
      'accepted',
      'rejected',
    ]);
    expect(await slotCount(p)).toBe(0);
  });

  it('expires invites and windows, and frees abandoned slots', async () => {
    const p = await published();
    const [stale, ended, live] = [
      await invite(p),
      await invite(p),
      await invite(p),
    ];
    await accept(p, ended, oid()).expect(200);
    await accept(p, live, oid()).expect(200);
    await referrals.updateOne(
      { _id: stale.referral.id },
      { inviteExpiresAt: new Date(0) },
    );
    await referrals.updateOne(
      { _id: ended.referral.id },
      { attributionExpiresAt: new Date(0) },
    );
    await programs.updateOne(
      { _id: p.programId },
      { $push: { slots: { referralId: oid(), at: new Date(0) } } },
    );
    expect(await service.runLifecycleJobs()).toMatchObject({
      invitesExpired: 1,
      windowsEnded: 1,
      slotsFreed: 1,
    });
    expect(await slotCount(p)).toBe(1);
    expect(await service.runLifecycleJobs()).toMatchObject({
      invitesExpired: 0,
      windowsEnded: 0,
      slotsFreed: 0,
    });
  });

  it('recovers an event whose listener failed, exactly once', async () => {
    const p = await published();
    events.emit.mockImplementationOnce(() => {
      throw new Error('listener down');
    });
    const created = await invite(p);
    events.emit.mockClear();
    const runs = await Promise.all([
      service.runLifecycleJobs(),
      service.runLifecycleJobs(),
    ]);
    expect(runs[0].published + runs[1].published).toBe(1);
    expect(events.emit).toHaveBeenCalledWith(
      'career.employer_referral.status_changed',
      expect.objectContaining({ eventId: `${created.referral.id}:1` }),
    );
  });

  it('pages through results', async () => {
    const p = await published();
    const referrer = oid();
    for (let i = 0; i < 3; i++) await invite(p, referrer);
    const first = (
      await call('get', 'employer-referrals/sent?limit=2', referrer).expect(200)
    ).body as ReferralPageDto;
    const second = (
      await call(
        'get',
        `employer-referrals/sent?limit=2&cursor=${first.nextCursor}`,
        referrer,
      ).expect(200)
    ).body as ReferralPageDto;
    expect([first.items.length, second.items.length]).toEqual([2, 1]);
    expect(second.nextCursor).toBeNull();
  });
});
