import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SessionService } from '../session/session.service';
import { CapstoneGuardianConsentAuditService } from './capstone-guardian-consent-audit.service';
import { CapstoneGuardianConsentController } from './capstone-guardian-consent.controller';
import { CapstoneGuardianConsentRepository } from './capstone-guardian-consent.repository';
import { CapstoneGuardianConsentService } from './capstone-guardian-consent.service';

const secret = 'guardian-consent-integration-secret-32chars';
const base = '/capstone-guardian-consent/tenants/tenant-a';

describe('CapstoneGuardianConsentController HTTP integration', () => {
  let app: INestApplication;
  let jwt: JwtService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret, signOptions: { algorithm: 'HS256' } }),
      ],
      controllers: [CapstoneGuardianConsentController],
      providers: [
        CapstoneGuardianConsentService,
        CapstoneGuardianConsentRepository,
        CapstoneGuardianConsentAuditService,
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

  it('rejects anonymous callers, librarians and invalid payloads', async () => {
    const body = {
      idempotencyKey: 'http-req-0001',
      projectId: 'project-1',
      participantId: 'student-1',
      basis: 'minor_participant',
      requiredScopes: ['project_participation'],
      materialVersion: 1,
      materialHash: 'a'.repeat(64),
    };
    await request(app.getHttpServer())
      .post(`${base}/requirements`)
      .send(body)
      .expect(401);
    await request(app.getHttpServer())
      .post(`${base}/requirements`)
      .set('Authorization', token('lib-1', 'librarian'))
      .send(body)
      .expect(403);
    await request(app.getHttpServer())
      .post(`${base}/requirements`)
      .set('Authorization', token('admin-1', 'admin'))
      .send({ ...body, guardianEmail: 'guardian@example.com' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`${base}/requirements`)
      .set('Authorization', token('student-1', 'student'))
      .send(body)
      .expect(403);
  });

  it('runs requirement → relationship → grant → standing over HTTP', async () => {
    const admin = token('admin-1', 'admin');
    await request(app.getHttpServer())
      .post(`${base}/requirements`)
      .set('Authorization', admin)
      .send({
        idempotencyKey: 'http-req-0002',
        projectId: 'project-1',
        participantId: 'student-1',
        basis: 'minor_participant',
        requiredScopes: ['project_participation', 'data_processing'],
        materialVersion: 1,
        materialHash: 'a'.repeat(64),
      })
      .expect(201);

    const rel = await request(app.getHttpServer())
      .post(`${base}/relationships`)
      .set('Authorization', admin)
      .send({
        idempotencyKey: 'http-rel-0002',
        participantId: 'student-1',
        guardianId: 'guardian-1',
        relationship: 'legal_guardian',
        verifiedRelationshipRef: 'provider:ref-123',
        verificationStatus: 'verified',
      })
      .expect(201);

    const grant = await request(app.getHttpServer())
      .post(`${base}/consents`)
      .set('Authorization', token('guardian-1', 'student'))
      .send({
        idempotencyKey: 'http-grant-02',
        projectId: 'project-1',
        participantId: 'student-1',
        relationshipId: rel.body.id,
        scopes: ['project_participation', 'data_processing'],
        materialVersion: 1,
        materialHash: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      })
      .expect(201);
    expect(grant.body.status).toBe('granted');
    expect(JSON.stringify(grant.body)).not.toContain('provider:ref-123');

    const standing = await request(app.getHttpServer())
      .get(`${base}/standing?projectId=project-1&participantId=student-1`)
      .set('Authorization', token('student-1', 'student'))
      .expect(200);
    expect(standing.body.standing).toBe('current');
    expect(standing.body.compliant).toBe(true);
  });
});
