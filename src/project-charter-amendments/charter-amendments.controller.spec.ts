import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SessionService } from '../session/session.service';
import { CharterAmendmentsAuditService } from './charter-amendments-audit.service';
import { CharterAmendmentsController } from './charter-amendments.controller';
import { CharterAmendmentsRepository } from './charter-amendments.repository';
import { CharterAmendmentsService } from './charter-amendments.service';

const secret = 'charter-amendments-integration-secret-32';
const base = '/charter-amendments/tenants/tenant-a';
const today = () => new Date().toISOString().slice(0, 10);

describe('CharterAmendmentsController HTTP integration (CAPSTONE-052)', () => {
  let app: INestApplication;
  let jwt: JwtService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret, signOptions: { algorithm: 'HS256' } }),
      ],
      controllers: [CharterAmendmentsController],
      providers: [
        CharterAmendmentsService,
        CharterAmendmentsRepository,
        CharterAmendmentsAuditService,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => secret } },
        { provide: SessionService, useValue: {} },
        { provide: Reflector, useValue: new Reflector() },
      ],
    }).compile();
    jwt = moduleRef.get(JwtService);
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const token = (sub: string, role: string) =>
    `Bearer ${jwt.sign({ sub, email: `${sub}@example.com`, role })}`;
  const http = () => request(app.getHttpServer());

  async function seed() {
    await http()
      .post(`${base}/charters/charter-1/register`)
      .set('Authorization', token('admin-1', 'admin'))
      .send({
        projectId: 'project-1',
        currentVersion: 1,
        members: {
          'owner-1': 'owner',
          'approver-1': 'approver',
          'viewer-1': 'viewer',
        },
      })
      .expect(201);
  }

  const proposalBody = (key: string) => ({
    idempotencyKey: key,
    title: 'Amend scope',
    rationale: 'Needed for delivery',
    baseVersion: 1,
    changes: [
      { section: 'scope', summary: 'Narrow scope', content: 'Scope v2' },
    ],
    requiredApprovers: ['approver-1'],
    effectiveDate: today(),
  });

  it('rejects anonymous and librarian callers', async () => {
    await http().get(`${base}/charters/charter-1/amendments`).expect(401);
    await seed();
    await http()
      .get(`${base}/charters/charter-1/amendments`)
      .set('Authorization', token('lib-1', 'librarian'))
      .expect(403);
  });

  it('validates input and rejects unknown fields', async () => {
    await seed();
    const owner = token('owner-1', 'student');
    const post = (payload: object) =>
      http()
        .post(`${base}/charters/charter-1/amendments`)
        .set('Authorization', owner)
        .send(payload);
    await post(proposalBody('short')).expect(400);
    await post({ ...proposalBody('amend-key-001'), createdBy: 'evil' }).expect(
      400,
    );
    await post({
      ...proposalBody('amend-key-001'),
      changes: [{ section: 'nope', summary: 'x', content: 'y' }],
    }).expect(400);
    await post({
      ...proposalBody('amend-key-001'),
      effectiveDate: '15-01-2027',
    }).expect(400);
  });

  it('runs propose → approve → activate → versions over HTTP', async () => {
    await seed();
    const owner = token('owner-1', 'student');
    const approver = token('approver-1', 'tutor');

    const created = await http()
      .post(`${base}/charters/charter-1/amendments`)
      .set('Authorization', owner)
      .send(proposalBody('amend-key-001'))
      .expect(201);
    expect(created.body.status).toBe('proposed');
    expect(created.body.impact.changedSections).toEqual(['scope']);

    // Viewer cannot approve; proposer cannot self-approve.
    await http()
      .post(`${base}/amendments/${created.body.id}/approve`)
      .set('Authorization', token('viewer-1', 'student'))
      .send({ idempotencyKey: 'approve-key-001' })
      .expect(403);
    await http()
      .post(`${base}/amendments/${created.body.id}/approve`)
      .set('Authorization', owner)
      .send({ idempotencyKey: 'approve-key-002' })
      .expect(403);

    const approved = await http()
      .post(`${base}/amendments/${created.body.id}/approve`)
      .set('Authorization', approver)
      .send({ idempotencyKey: 'approve-key-003' })
      .expect(201);
    expect(approved.body.status).toBe('approved');

    const effective = await http()
      .post(`${base}/amendments/${created.body.id}/activate`)
      .set('Authorization', owner)
      .send({ idempotencyKey: 'activate-key-001' })
      .expect(201);
    expect(effective.body.status).toBe('effective');
    expect(effective.body.proposedVersion).toBe(2);

    const versions = await http()
      .get(`${base}/charters/charter-1/versions`)
      .set('Authorization', owner)
      .expect(200);
    expect(versions.body).toHaveLength(1);
    expect(versions.body[0].version).toBe(2);
    expect(versions.body[0].previousVersion).toBe(1);

    // Cross-tenant read is a 404, not an existence oracle.
    await http()
      .get(`/charter-amendments/tenants/tenant-b/amendments/${created.body.id}`)
      .set('Authorization', owner)
      .expect(404);
  });
});
