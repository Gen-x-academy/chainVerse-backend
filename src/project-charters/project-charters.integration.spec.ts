import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EventEmitterModule, EventEmitter2 } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import request from 'supertest';

import { ProjectChartersModule } from './project-charters.module';
import { ProjectCharter } from './entities/project-charter.entity';
import { ProjectCharterTermAcceptance } from './entities/project-charter-term-acceptance.entity';
import { ProjectCharterStatus } from './enums/project-charter-status.enum';
import { ProjectCharterType } from './enums/project-charter-type.enum';
import { ProjectCharterService } from './project-charters.service';
import { ProjectCharterRepository } from './repositories/project-charter.repository';
import { ProjectCharterTermAcceptanceRepository } from './repositories/project-charter-term-acceptance.repository';

import { TermsConditionsManagementModule } from '../terms-conditions-management/terms-conditions-management.module';
import { TermsCondition } from '../terms-conditions-management/entities/terms-condition.entity';
import { TermsConditionVersion } from '../terms-conditions-management/entities/terms-condition-version.entity';
import { TermsConditionStatus } from '../terms-conditions-management/enums/terms-condition-status.enum';
import { TermsConditionsService } from '../terms-conditions-management/terms-conditions.service';

import { CapstoneConductModule } from '../capstone-conduct/capstone-conduct.module';
import { CapstoneConductPolicy } from '../capstone-conduct/entities/capstone-conduct-policy.entity';
import { CapstoneConductPolicyVersion } from '../capstone-conduct/entities/capstone-conduct-policy-version.entity';
import { CapstoneConductStatus } from '../capstone-conduct/enums/capstone-conduct-status.enum';
import { CapstoneConductService } from '../capstone-conduct/capstone-conduct.service';

import { IdempotencyModule } from '../idempotency/idempotency.module';
import { IdempotencyRecord } from '../idempotency/entities/idempotency-record.entity';
import { IdempotencyService } from '../idempotency/idempotency.service';

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const OWNER_ID = 'user-owner-1';
const MEMBER_ID = 'user-member-1';
const OUTSIDER_ID = 'user-outsider-1';

const TERMS_CONDITION_ID = 'terms-cond-1';
const TERMS_VERSION_ID = 'terms-version-1';
const CONDUCT_POLICY_ID = 'conduct-policy-1';
const CONDUCT_VERSION_ID = 'conduct-version-1';

interface CharterPayload {
  title: string;
  summary: string;
  type: ProjectCharterType;
  scope: Record<string, unknown>;
  outcomes: Array<Record<string, unknown>>;
  roles: Array<Record<string, unknown>>;
  governance: Record<string, unknown>;
  communication: Record<string, unknown>;
  timeline: Record<string, unknown>;
  funding: Record<string, unknown>;
  intellectualProperty: Record<string, unknown>;
  dataManagement: Record<string, unknown>;
  publication: Record<string, unknown>;
  conduct: Record<string, unknown>;
  acceptedTermVersions: Array<{ termVersionId: string; termConditionId: string }>;
}

function buildCharterPayload(overrides: Partial<CharterPayload> = {}): CharterPayload {
  return {
    title: 'Capstone Research Charter',
    summary: 'Charter governing a capstone research project.',
    type: ProjectCharterType.CAPSTONE,
    scope: { description: 'Research scope', inclusions: ['a'], exclusions: ['b'] },
    outcomes: [{ description: 'Outcome 1', metric: 'metric-1' }],
    roles: [{ role: 'OWNER', userId: OWNER_ID }, { role: 'MEMBER', userId: MEMBER_ID }],
    governance: { decisionModel: 'CONSENSUS', quorum: 2 },
    communication: { cadence: 'WEEKLY', channels: ['email'] },
    timeline: { startDate: '2026-01-01', endDate: '2026-06-01' },
    funding: { currency: 'USD', amount: 1000 },
    intellectualProperty: { ownership: 'SHARED', license: 'MIT' },
    dataManagement: { classification: 'INTERNAL', retentionDays: 365 },
    publication: { policy: 'OPEN', embargoDays: 30 },
    conduct: { policyVersionId: CONDUCT_VERSION_ID, policyId: CONDUCT_POLICY_ID },
    acceptedTermVersions: [
      { termVersionId: TERMS_VERSION_ID, termConditionId: TERMS_CONDITION_ID },
    ],
    ...overrides,
  };
}

describe('ProjectChartersModule integration', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let charterRepo: Repository<ProjectCharter>;
  let termAcceptanceRepo: Repository<ProjectCharterTermAcceptance>;
  let termsConditionRepo: Repository<TermsCondition>;
  let termsVersionRepo: Repository<TermsConditionVersion>;
  let conductPolicyRepo: Repository<CapstoneConductPolicy>;
  let conductVersionRepo: Repository<CapstoneConductPolicyVersion>;
  let idempotencyRepo: Repository<IdempotencyRecord>;
  let charterService: ProjectCharterService;
  let termsService: TermsConditionsService;
  let conductService: CapstoneConductService;
  let idempotencyService: IdempotencyService;
  let eventEmitter: EventEmitter2;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          dropSchema: true,
          synchronize: true,
          entities: [
            ProjectCharter,
            ProjectCharterTermAcceptance,
            TermsCondition,
            TermsConditionVersion,
            CapstoneConductPolicy,
            CapstoneConductPolicyVersion,
            IdempotencyRecord,
          ],
        }),
        EventEmitterModule.forRoot(),
        ScheduleModule.forRoot(),
        ProjectChartersModule,
        TermsConditionsManagementModule,
        CapstoneConductModule,
        IdempotencyModule,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    dataSource = moduleRef.get(DataSource);
    charterRepo = moduleRef.get(getRepositoryToken(ProjectCharter));
    termAcceptanceRepo = moduleRef.get(getRepositoryToken(ProjectCharterTermAcceptance));
    termsConditionRepo = moduleRef.get(getRepositoryToken(TermsCondition));
    termsVersionRepo = moduleRef.get(getRepositoryToken(TermsConditionVersion));
    conductPolicyRepo = moduleRef.get(getRepositoryToken(CapstoneConductPolicy));
    conductVersionRepo = moduleRef.get(getRepositoryToken(CapstoneConductPolicyVersion));
    idempotencyRepo = moduleRef.get(getRepositoryToken(IdempotencyRecord));

    charterService = moduleRef.get(ProjectCharterService);
    termsService = moduleRef.get(TermsConditionsService);
    conductService = moduleRef.get(CapstoneConductService);
    idempotencyService = moduleRef.get(IdempotencyService);
    eventEmitter = moduleRef.get(EventEmitter2);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(async () => {
    await dataSource.synchronize(true);
    await seedDependencies();
  });

  async function seedDependencies(): Promise<void> {
    const termsCondition = termsConditionRepo.create({
      id: TERMS_CONDITION_ID,
      tenantId: TENANT_A,
      name: 'Capstone Terms',
      status: TermsConditionStatus.ACTIVE,
    });
    await termsConditionRepo.save(termsCondition);

    const termsVersion = termsVersionRepo.create({
      id: TERMS_VERSION_ID,
      termConditionId: TERMS_CONDITION_ID,
      version: 1,
      content: 'Terms content',
      status: TermsConditionStatus.ACTIVE,
      effectiveAt: new Date('2025-01-01T00:00:00Z'),
    });
    await termsVersionRepo.save(termsVersion);

    const conductPolicy = conductPolicyRepo.create({
      id: CONDUCT_POLICY_ID,
      tenantId: TENANT_A,
      name: 'Capstone Conduct',
      status: CapstoneConductStatus.ACTIVE,
    });
    await conductPolicyRepo.save(conductPolicy);

    const conductVersion = conductVersionRepo.create({
      id: CONDUCT_VERSION_ID,
      policyId: CONDUCT_POLICY_ID,
      version: 1,
      content: 'Conduct content',
      status: CapstoneConductStatus.ACTIVE,
      effectiveAt: new Date('2025-01-01T00:00:00Z'),
    });
    await conductVersionRepo.save(conductVersion);
  }

  describe('end-to-end charter creation', () => {
    it('creates a charter with accepted term versions and conduct compliance', async () => {
      const payload = buildCharterPayload();

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(201);

      expect(response.body).toMatchObject({
        tenantId: TENANT_A,
        title: payload.title,
        status: ProjectCharterStatus.DRAFT,
      });

      const charterId = response.body.id;
      const stored = await charterRepo.findOne({ where: { id: charterId } });
      expect(stored).toBeDefined();
      expect(stored?.tenantId).toBe(TENANT_A);

      const acceptances = await termAcceptanceRepo.find({ where: { charterId } });
      expect(acceptances).toHaveLength(1);
      expect(acceptances[0].termVersionId).toBe(TERMS_VERSION_ID);
      expect(acceptances[0].acceptedBy).toBe(OWNER_ID);
    });

    it('rejects charter creation when a term version is missing or inactive', async () => {
      const payload = buildCharterPayload({
        acceptedTermVersions: [
          { termVersionId: 'missing-version', termConditionId: TERMS_CONDITION_ID },
        ],
      });

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(400);

      expect(response.body.message).toMatch(/term version/i);
      const count = await charterRepo.count();
      expect(count).toBe(0);
    });

    it('rejects charter creation when conduct policy version is not compliant', async () => {
      await conductVersionRepo.update(
        { id: CONDUCT_VERSION_ID },
        { status: CapstoneConductStatus.REVOKED },
      );

      const payload = buildCharterPayload();

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(400);

      expect(response.body.message).toMatch(/conduct/i);
      const count = await charterRepo.count();
      expect(count).toBe(0);
    });

    it('rejects invalid input with validation errors', async () => {
      const payload = buildCharterPayload({ title: '' });

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(400);

      expect(response.body.message).toBeDefined();
    });
  });

  describe('authorization and tenant boundaries', () => {
    it('denies creation when user is not authorized', async () => {
      const payload = buildCharterPayload();

      await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OUTSIDER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(403);
    });

    it('enforces tenant isolation when reading a charter', async () => {
      const payload = buildCharterPayload();
      const created = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(201);

      await request(app.getHttpServer())
        .get(`/project-charters/${created.body.id}`)
        .set('x-tenant-id', TENANT_B)
        .set('x-user-id', OWNER_ID)
        .expect(404);
    });
  });

  describe('idempotent retries', () => {
    it('returns the same charter for repeated idempotency key', async () => {
      const payload = buildCharterPayload();
      const key = randomUUID();

      const first = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', key)
        .send(payload)
        .expect(201);

      const second = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', key)
        .send(payload)
        .expect(201);

      expect(second.body.id).toBe(first.body.id);
      const count = await charterRepo.count();
      expect(count).toBe(1);
      const acceptances = await termAcceptanceRepo.count();
      expect(acceptances).toBe(1);
    });
  });

  describe('concurrent requests', () => {
    it('does not duplicate charters or term acceptances under concurrency', async () => {
      const payload = buildCharterPayload();
      const key = randomUUID();

      const results = await Promise.all(
        Array.from({ length: 5 }).map(() =>
          request(app.getHttpServer())
            .post('/project-charters')
            .set('x-tenant-id', TENANT_A)
            .set('x-user-id', OWNER_ID)
            .set('idempotency-key', key)
            .send(payload),
        ),
      );

      const ids = new Set(results.map((r) => r.body.id));
      expect(ids.size).toBe(1);
      const count = await charterRepo.count();
      expect(count).toBe(1);
      const acceptances = await termAcceptanceRepo.count();
      expect(acceptances).toBe(1);
    });
  });

  describe('dependency failure handling', () => {
    it('fails cleanly when terms service is unavailable', async () => {
      const payload = buildCharterPayload();
      const spy = jest
        .spyOn(termsService, 'getActiveVersion')
        .mockRejectedValueOnce(new Error('terms service unavailable'));

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload);

      expect([500, 502, 503]).toContain(response.status);
      const count = await charterRepo.count();
      expect(count).toBe(0);
      spy.mockRestore();
    });

    it('fails cleanly when conduct service is unavailable', async () => {
      const payload = buildCharterPayload();
      const spy = jest
        .spyOn(conductService, 'validateCompliance')
        .mockRejectedValueOnce(new Error('conduct service unavailable'));

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload);

      expect([500, 502, 503]).toContain(response.status);
      const count = await charterRepo.count();
      expect(count).toBe(0);
      spy.mockRestore();
    });

    it('fails cleanly when idempotency service is unavailable', async () => {
      const payload = buildCharterPayload();
      const spy = jest
        .spyOn(idempotencyService, 'checkAndStore')
        .mockRejectedValueOnce(new Error('idempotency service unavailable'));

      const response = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload);

      expect([500, 502, 503]).toContain(response.status);
      const count = await charterRepo.count();
      expect(count).toBe(0);
      spy.mockRestore();
    });
  });

  describe('lifecycle transitions', () => {
    it('rejects stale or invalid status transitions with actionable errors', async () => {
      const payload = buildCharterPayload();
      const created = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .set('idempotency-key', randomUUID())
        .send(payload)
        .expect(201);

      const charterId = created.body.id;

      await request(app.getHttpServer())
        .patch(`/project-charters/${charterId}/status`)
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .send({ status: ProjectCharterStatus.ACTIVE })
        .expect(200);

      const stale = await request(app.getHttpServer())
        .patch(`/project-charters/${charterId}/status`)
        .set('x-tenant-id', TENANT_A)
        .set('x-user-id', OWNER_ID)
        .send({ status: ProjectCharterStatus.DRAFT })
        .expect(409);

      expect(stale.body.message).toMatch(/transition/i);
    });
  });
});