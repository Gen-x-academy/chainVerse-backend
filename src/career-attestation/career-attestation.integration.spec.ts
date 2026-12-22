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
  ProfessionalReference,
  ProfessionalReferenceSchema,
} from '../career/schemas/professional-reference.schema';
import { CareerReferenceCryptoService } from '../career/services/career-reference-crypto.service';
import { AuditService } from '../common/audit/audit.service';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from '../organization-member/schemas/organization-member.schema';
import { SessionService } from '../session/session.service';
import { CareerAttestationCryptoService } from './career-attestation-crypto.service';
import { CareerAttestationController } from './career-attestation.controller';
import { DAY_MS } from './career-attestation.domain';
import type {
  PreparedAttestationDto,
  SignedAttestationDto,
} from './career-attestation.dto';
import {
  CareerAttestation,
  CareerAttestationSchema,
} from './career-attestation.schema';
import { CareerAttestationService } from './career-attestation.service';

const JWT_SECRET = 'attestation-integration-secret-at-least-32';
const NARRATIVE = 'Led the ledger migration under pressure';
const oid = () => new Types.ObjectId().toString();
type Json = Record<string, unknown>;

describe('Career attestations (HTTP + MongoDB)', () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let baseUrl: string;
  let jwt: JwtService;
  let service: CareerAttestationService;
  let referenceCrypto: CareerReferenceCryptoService;
  let attestations: Model<CareerAttestation>;
  let references: Model<ProfessionalReference>;
  let employers: Model<EmployerProfile>;
  let members: Model<OrganizationMember>;
  const audit = { record: jest.fn() };
  const events = { emit: jest.fn() };

  const config: Record<string, string> = {
    jwtSecret: JWT_SECRET,
    'careerReference.intentSecret': 'x'.repeat(40),
    'careerReference.encryptionKey': Buffer.alloc(32, 7).toString('base64'),
  };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret: JWT_SECRET }),
        MongooseModule.forRoot(mongo.getUri()),
        MongooseModule.forFeature([
          { name: CareerAttestation.name, schema: CareerAttestationSchema },
          {
            name: ProfessionalReference.name,
            schema: ProfessionalReferenceSchema,
          },
          { name: EmployerProfile.name, schema: EmployerProfileSchema },
          { name: OrganizationMember.name, schema: OrganizationMemberSchema },
        ]),
      ],
      controllers: [CareerAttestationController],
      providers: [
        CareerAttestationService,
        CareerAttestationCryptoService,
        CareerReferenceCryptoService,
        { provide: AuditService, useValue: audit },
        { provide: EventEmitter2, useValue: events },
        {
          provide: ConfigService,
          useValue: { get: (key: string) => config[key] },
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
    // Listen once: per-request ephemeral servers reset concurrent calls.
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    jwt = moduleRef.get(JwtService);
    service = moduleRef.get(CareerAttestationService);
    referenceCrypto = moduleRef.get(CareerReferenceCryptoService);
    attestations = moduleRef.get(getModelToken(CareerAttestation.name));
    references = moduleRef.get(getModelToken(ProfessionalReference.name));
    employers = moduleRef.get(getModelToken(EmployerProfile.name));
    members = moduleRef.get(getModelToken(OrganizationMember.name));
    await attestations.syncIndexes();
  }, 60_000);

  beforeEach(async () => {
    await Promise.all([
      attestations.deleteMany({}),
      references.deleteMany({}),
      employers.deleteMany({}),
      members.deleteMany({}),
    ]);
    audit.record.mockReset().mockResolvedValue(null);
    events.emit.mockReset();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  // ── helpers ───────────────────────────────────────────────────────────────

  const bearer = (sub: string, role = 'student') =>
    `Bearer ${jwt.sign({ sub, email: `${sub}@example.test`, role })}`;

  const call = (
    method: 'get' | 'post' | 'delete',
    path: string,
    auth?: string,
    body?: object,
  ) => {
    const req = request(baseUrl)[method](`/career/${path}`);
    if (auth) void req.set('Authorization', auth);
    return req.send(body);
  };

  async function employer(status = 'active') {
    const organizationId = oid();
    const adminId = oid();
    await employers.create({ organizationId, name: 'Acme', status });
    await members.create({ organizationId, userId: adminId, role: 'admin' });
    return { organizationId, adminId };
  }

  async function reference(extra: Json = {}) {
    const fingerprint = referenceCrypto.recipientFingerprint(
      `${oid()}@example.test`,
    );
    const expiresAt = new Date(Date.now() + 10 * DAY_MS);
    const doc = await references.create({
      candidateId: oid(),
      purposeType: 'career',
      disclosurePurpose: 'Confidential purpose text',
      requestedClaims: ['Delivery', 'Teamwork'],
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
    return {
      id: doc.id as string,
      candidateId: doc.candidateId,
      intent: referenceCrypto.createIntent(
        doc.id as string,
        fingerprint,
        expiresAt,
      ),
    };
  }

  const draft = (intent: string, extra: Json = {}): Json => ({
    intent,
    relationship: 'manager',
    relationshipStartYear: 2020,
    relationshipConfirmed: true,
    claims: [
      { claim: 'Delivery', assessment: 'confirmed', statement: NARRATIVE },
      { claim: 'Teamwork', assessment: 'not_observed' },
    ],
    reuse: 'candidate_controlled',
    maxEmployers: 2,
    validForDays: 90,
    ...extra,
  });

  const prepare = async (intent: string, extra: Json = {}) =>
    (
      await call(
        'post',
        'attestations/prepare',
        undefined,
        draft(intent, extra),
      ).expect(200)
    ).body as PreparedAttestationDto;

  const signBody = (p: PreparedAttestationDto) => ({
    signingIntent: p.signingIntent,
    digest: p.digest,
    consent: true,
  });

  async function signed(refExtra: Json = {}, draftExtra: Json = {}) {
    const ref = await reference(refExtra);
    const prepared = await prepare(ref.intent, draftExtra);
    const res = await call(
      'post',
      'attestations/sign',
      undefined,
      signBody(prepared),
    ).expect(200);
    return { ref, prepared, signed: res.body as SignedAttestationDto };
  }

  const errorOf = (res: { body: unknown }) =>
    (res.body as { errorCode?: string }).errorCode;

  // ── signing ───────────────────────────────────────────────────────────────

  it('binds the signed content and never exposes the narrative publicly', async () => {
    const { ref, prepared, signed: s } = await signed();
    expect(s.status).toBe('active');
    expect(+new Date(s.expiresAt) - +new Date(s.issuedAt)).toBe(90 * DAY_MS);

    const verified = await call('post', 'attestations/verify', undefined, {
      attestationId: s.attestationId,
      digest: s.digest,
    }).expect(200);
    expect(Object.keys(verified.body as Json).sort()).toEqual([
      'expiresAt',
      'issuedAt',
      'revokedAt',
      'status',
      'valid',
      'version',
    ]);
    expect((verified.body as Json).valid).toBe(true);
    await call('post', 'attestations/verify', undefined, {
      attestationId: s.attestationId,
      digest: 'a'.repeat(64),
    }).expect(404);

    const raw = JSON.stringify(
      await attestations
        .findById(s.attestationId)
        .lean()
        .select('+encryptedStatements'),
    );
    const outward = JSON.stringify([
      prepared,
      audit.record.mock.calls,
      events.emit.mock.calls,
    ]);
    for (const text of [raw, outward]) expect(text).not.toContain(NARRATIVE);
    expect(outward).not.toContain('Confidential purpose text');
    expect(JSON.stringify(events.emit.mock.calls)).not.toContain(
      ref.candidateId,
    );
  });

  it('needs an accepted, unexpired request and an untampered intent', async () => {
    for (const extra of [
      { status: 'pending' },
      { status: 'declined' },
      { status: 'cancelled' },
      { expiresAt: new Date(Date.now() - 1000) },
    ]) {
      const ref = await reference(extra);
      const res = await call(
        'post',
        'attestations/prepare',
        undefined,
        draft(ref.intent),
      ).expect(404);
      expect(errorOf(res)).toBe('RES_CAREER_ATTESTATION_NOT_FOUND');
    }
    const ref = await reference();
    await call(
      'post',
      'attestations/prepare',
      undefined,
      draft(`${ref.intent.slice(0, -2)}zz`),
    ).expect(404);
  });

  it('keeps request, signing and management intents separate', async () => {
    const { ref, prepared, signed: s } = await signed();
    const sign = (signingIntent: string) =>
      call('post', 'attestations/sign', undefined, {
        ...signBody(prepared),
        signingIntent,
      });
    await sign(ref.intent).expect(404);
    await sign(s.managementIntent).expect(404);
    for (const managementIntent of [ref.intent, prepared.signingIntent]) {
      await call('post', 'attestations/revoke', undefined, {
        managementIntent,
        reasonCode: 'referee_withdrew',
      }).expect(404);
    }
    await call(
      'post',
      'attestations/prepare',
      undefined,
      draft(prepared.signingIntent),
    ).expect(404);
  });

  it('rejects claims, relationships and policies that do not fit', async () => {
    const ref = await reference();
    for (const extra of [
      { claims: [{ claim: 'Unrequested', assessment: 'confirmed' }] },
      {
        claims: [
          { claim: 'Delivery', assessment: 'confirmed' },
          { claim: 'Delivery', assessment: 'not_confirmed' },
        ],
      },
      { claims: [] },
      { relationshipConfirmed: false },
      { relationshipStartYear: 2021, relationshipEndYear: 2019 },
      { relationshipStartYear: 2150 },
      { reuse: 'single_opportunity', maxEmployers: 1 },
      { validForDays: 5 },
      { unexpected: true },
    ]) {
      await call(
        'post',
        'attestations/prepare',
        undefined,
        draft(ref.intent, extra),
      ).expect(400);
    }
    expect(await attestations.countDocuments()).toBe(0);
  });

  it('only signs the exact latest version, with consent', async () => {
    const ref = await reference();
    const first = await prepare(ref.intent);
    expect((await prepare(ref.intent)).version).toBe(1);
    const second = await prepare(ref.intent, { validForDays: 120 });
    expect(second.version).toBe(2);
    expect(second.digest).not.toBe(first.digest);

    const stale = await call(
      'post',
      'attestations/sign',
      undefined,
      signBody(first),
    ).expect(409);
    expect(errorOf(stale)).toBe('BIZ_CAREER_ATTESTATION_STALE_VERSION');
    await call('post', 'attestations/sign', undefined, {
      ...signBody(second),
      digest: first.digest,
    }).expect(409);
    await call('post', 'attestations/sign', undefined, {
      ...signBody(second),
      consent: false,
    }).expect(400);
    await call('post', 'attestations/sign', undefined, signBody(second)).expect(
      200,
    );
    await call(
      'post',
      'attestations/prepare',
      undefined,
      draft(ref.intent),
    ).expect(422);
  });

  it('expires signing intents', async () => {
    const ref = await reference();
    const prepared = await prepare(ref.intent);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 2 * 3_600_000);
    try {
      await expect(service.sign(signBody(prepared))).rejects.toMatchObject({
        errorCode: 'RES_CAREER_ATTESTATION_NOT_FOUND',
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('refuses to sign once the candidate cancels the request', async () => {
    const ref = await reference();
    const prepared = await prepare(ref.intent);
    await references.updateOne({ _id: ref.id }, { status: 'cancelled' });
    await call(
      'post',
      'attestations/sign',
      undefined,
      signBody(prepared),
    ).expect(404);
  });

  // ── concurrency and retries ───────────────────────────────────────────────

  it('creates one draft from simultaneous prepares', async () => {
    const ref = await reference();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => prepare(ref.intent)),
    );
    expect(new Set(results.map((r) => r.attestationId)).size).toBe(1);
    expect(new Set(results.map((r) => r.version))).toEqual(new Set([1]));
    expect(await attestations.countDocuments()).toBe(1);
  });

  it('issues once and publishes once from simultaneous signatures', async () => {
    const ref = await reference();
    const prepared = await prepare(ref.intent);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => service.sign(signBody(prepared))),
    );
    expect(new Set(results.map((r) => +new Date(r.issuedAt))).size).toBe(1);
    expect(new Set(results.map((r) => r.managementIntent)).size).toBe(1);
    expect(events.emit).toHaveBeenCalledTimes(1);
    const doc = await attestations.findOne();
    expect(doc?.history.map((h) => h.to)).toEqual(['draft', 'active']);
  });

  it('never exceeds the employer cap under concurrent sharing', async () => {
    const { ref, signed: s } = await signed();
    const orgs = await Promise.all(Array.from({ length: 5 }, () => employer()));
    const results = await Promise.all(
      orgs.map((o) =>
        call(
          'post',
          `attestations/${s.attestationId}/shares`,
          bearer(ref.candidateId),
          { organizationId: o.organizationId },
        ),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    const refused = results.filter((r) => r.status === 422);
    expect(refused).toHaveLength(3);
    expect(errorOf(refused[0])).toBe('BIZ_CAREER_ATTESTATION_REUSE_DENIED');
  });

  // ── disclosure ────────────────────────────────────────────────────────────

  it('discloses to the shared employer only, and audits the read', async () => {
    const { ref, signed: s } = await signed();
    const [a, b] = [await employer(), await employer()];
    const read = (org: string, user: string) =>
      call(
        'get',
        `organizations/${org}/attestations/${s.attestationId}`,
        bearer(user),
      );
    const share = (body: object, auth = bearer(ref.candidateId)) =>
      call('post', `attestations/${s.attestationId}/shares`, auth, body);

    await read(a.organizationId, a.adminId).expect(404);
    await share({ organizationId: a.organizationId }, bearer(oid())).expect(
      404,
    );
    await share({ organizationId: a.organizationId }).expect(200);
    await share({ organizationId: a.organizationId }).expect(200); // retry

    const res = await read(a.organizationId, a.adminId).expect(200);
    expect(JSON.stringify(res.body)).toContain(NARRATIVE);
    expect(res.body).not.toHaveProperty('sharedWith');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'career_attestation.read' }),
    );
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(NARRATIVE);

    await read(b.organizationId, b.adminId).expect(404); // other tenant
    await read(a.organizationId, b.adminId).expect(403); // not a member
    await members.create({
      organizationId: a.organizationId,
      userId: 'plain',
      role: 'member',
    });
    await read(a.organizationId, 'plain').expect(403);

    await call(
      'delete',
      `attestations/${s.attestationId}/shares/${a.organizationId}`,
      bearer(ref.candidateId),
    ).expect(200);
    await read(a.organizationId, a.adminId).expect(404);
  });

  it('counts withdrawn shares against the cap', async () => {
    const { ref, signed: s } = await signed({}, { maxEmployers: 1 });
    const [a, b] = [await employer(), await employer()];
    const auth = bearer(ref.candidateId);
    const path = `attestations/${s.attestationId}/shares`;
    await call('post', path, auth, { organizationId: a.organizationId }).expect(
      200,
    );
    await call('delete', `${path}/${a.organizationId}`, auth).expect(200);
    await call('post', path, auth, { organizationId: b.organizationId }).expect(
      422,
    );
    await call('post', path, auth, { organizationId: a.organizationId }).expect(
      200,
    );
  });

  it('pre-shares opportunity requests and blocks reuse when single-use', async () => {
    const [a, b] = [await employer(), await employer()];
    const { ref, signed: s } = await signed(
      {
        purposeType: 'opportunity',
        employerOrganizationId: a.organizationId,
        opportunityId: oid(),
      },
      { reuse: 'single_opportunity', maxEmployers: 1 },
    );
    const read = () =>
      call(
        'get',
        `organizations/${a.organizationId}/attestations/${s.attestationId}`,
        bearer(a.adminId),
      );
    await read().expect(200);
    await call(
      'post',
      `attestations/${s.attestationId}/shares`,
      bearer(ref.candidateId),
      { organizationId: b.organizationId },
    ).expect(422);
    await employers.updateOne(
      { organizationId: a.organizationId },
      { status: 'suspended' },
    );
    await read().expect(404);
  });

  it('shows statements to the candidate only with referee permission', async () => {
    for (const candidateMayReadStatements of [false, true]) {
      const { ref, signed: s } = await signed(
        {},
        { candidateMayReadStatements },
      );
      const res = await call(
        'get',
        `attestations/${s.attestationId}`,
        bearer(ref.candidateId),
      ).expect(200);
      expect(JSON.stringify(res.body).includes(NARRATIVE)).toBe(
        candidateMayReadStatements,
      );
    }
  });

  it('denies anonymous callers, other roles, and hides drafts', async () => {
    const { signed: s } = await signed();
    await call('get', 'attestations/me').expect(401);
    for (const role of ['tutor', 'librarian', 'admin', 'moderator']) {
      await call(
        'get',
        `attestations/${s.attestationId}`,
        bearer(oid(), role),
      ).expect(403);
    }
    const ref = await reference();
    const p = await prepare(ref.intent);
    const mine = await call(
      'get',
      'attestations/me',
      bearer(ref.candidateId),
    ).expect(200);
    expect(mine.body).toEqual([]);
    await call(
      'get',
      `attestations/${p.attestationId}`,
      bearer(ref.candidateId),
    ).expect(404);
  });

  it('stops trusting an attestation altered in the database', async () => {
    const { signed: s } = await signed();
    await attestations.updateOne(
      { _id: s.attestationId },
      { 'claims.1.assessment': 'confirmed' },
    );
    const res = await call('post', 'attestations/verify', undefined, {
      attestationId: s.attestationId,
      digest: s.digest,
    }).expect(200);
    expect((res.body as Json).valid).toBe(false);
  });

  // ── revocation, moderation, expiry ────────────────────────────────────────

  it('lets the referee or candidate revoke, idempotently, keeping history', async () => {
    const { ref, prepared, signed: s } = await signed();
    const revoke = () =>
      call('post', 'attestations/revoke', undefined, {
        managementIntent: s.managementIntent,
        reasonCode: 'referee_correction',
      }).expect(200);
    events.emit.mockClear();
    await revoke();
    await revoke();
    await call(
      'post',
      `attestations/${s.attestationId}/withdraw`,
      bearer(ref.candidateId),
    ).expect(200);
    expect(events.emit).toHaveBeenCalledTimes(1);

    const res = await call(
      'get',
      `attestations/${s.attestationId}`,
      bearer(ref.candidateId),
    ).expect(200);
    const history = (res.body as { history: Json[] }).history;
    expect(history.map((h) => h.to)).toEqual(['draft', 'active', 'revoked']);
    expect(history[2].reasonCode).toBe('referee_correction');
    // A late retry of the signature must not resurrect it.
    await call(
      'post',
      'attestations/sign',
      undefined,
      signBody(prepared),
    ).expect(422);
  });

  it('lets moderators suspend, restore and revoke', async () => {
    const { ref, signed: s } = await signed();
    const mod = bearer(oid(), 'moderator');
    const path = `attestations/${s.attestationId}/moderation`;
    const act = (action: string, reasonCode: string, auth = mod) =>
      call('post', path, auth, { action, reasonCode });
    const isValid = async () =>
      (
        (
          await call('post', 'attestations/verify', undefined, {
            attestationId: s.attestationId,
            digest: s.digest,
          })
        ).body as { valid: boolean }
      ).valid;

    for (const role of ['student', 'admin']) {
      await act('suspend', 'moderation_review', bearer(oid(), role)).expect(
        403,
      );
      await call('get', path, bearer(oid(), role)).expect(403);
    }
    await act(
      'suspend',
      'moderation_review',
      bearer(ref.candidateId, 'moderator'),
    ).expect(403);
    await act('suspend', 'fraud_confirmed').expect(400);

    await act('suspend', 'moderation_review').expect(200);
    expect(await isValid()).toBe(false);
    await act('restore', 'moderation_cleared').expect(200);
    expect(await isValid()).toBe(true);
    await call('get', path, mod).expect(200);
    await act('revoke', 'fraud_confirmed').expect(200);
    const res = await act('restore', 'moderation_cleared').expect(422);
    expect(errorOf(res)).toBe('BIZ_CAREER_ATTESTATION_INVALID_STATE');
  });

  it('expires on time, then erases statements after retention', async () => {
    const { ref, signed: s } = await signed();
    await attestations.updateOne(
      { _id: s.attestationId },
      { expiresAt: new Date(Date.now() - 1000) },
    );
    // Reported as expired before the job runs, and once swept.
    const list = await call(
      'get',
      'attestations/me',
      bearer(ref.candidateId),
    ).expect(200);
    expect((list.body as Json[])[0].status).toBe('expired');
    expect((await service.runLifecycleJobs()).expired).toBe(1);
    expect((await service.runLifecycleJobs()).expired).toBe(0);

    const later = new Date(Date.now() + 181 * DAY_MS);
    expect((await service.runLifecycleJobs(later)).purged).toBe(1);
    const doc = await attestations
      .findById(s.attestationId)
      .select('+encryptedStatements');
    expect(doc?.encryptedStatements).toBeNull();
    expect(doc?.claims[0].statementDigest).toEqual(expect.any(String));
  });

  it('revokes after request cancellation and abandons stale drafts', async () => {
    const { ref, signed: s } = await signed();
    const stale = await reference();
    await prepare(stale.intent);
    await references.updateOne({ _id: ref.id }, { status: 'cancelled' });
    const check = await call('post', 'attestations/verify', undefined, {
      attestationId: s.attestationId,
      digest: s.digest,
    });
    expect((check.body as Json).valid).toBe(false); // even before the job
    await attestations.updateOne(
      { referenceId: stale.id },
      { draftExpiresAt: new Date(0) },
    );
    expect(await service.runLifecycleJobs()).toMatchObject({
      revoked: 1,
      abandoned: 1,
    });
    const abandoned = await attestations
      .findOne({ referenceId: stale.id })
      .select('+encryptedStatements');
    expect(abandoned?.encryptedStatements).toBeNull();
  });

  it('recovers an event whose listener failed, exactly once', async () => {
    events.emit.mockImplementationOnce(() => {
      throw new Error('listener down');
    });
    const { signed: s } = await signed();
    events.emit.mockClear();
    const runs = await Promise.all([
      service.runLifecycleJobs(),
      service.runLifecycleJobs(),
    ]);
    expect(runs[0].published + runs[1].published).toBe(1);
    expect(events.emit).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(
      'career.attestation.status_changed',
      expect.objectContaining({ eventId: `${s.attestationId}:2` }),
    );
  });
});
