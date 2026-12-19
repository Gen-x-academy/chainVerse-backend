import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import { ProjectChartersController } from './project-charters.controller';
import { ProjectChartersService } from './project-charters.service';
import { ProjectChartersGuard } from './project-charters.guard';
import { RolesGuard } from '../auth/roles.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ROLES_KEY } from '../auth/roles.decorator';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { UserRole } from '../auth/user-role.enum';
import { ProjectCharterStatus } from './entities/project-charter.entity';
import { NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const USER_ID = 'user-1';
const CHARTER_ID = 'charter-1';

const baseCharter = {
  id: CHARTER_ID,
  tenantId: TENANT_A,
  title: 'Research Charter',
  status: ProjectCharterStatus.DRAFT,
  version: 1,
  createdBy: USER_ID,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const createDto = {
  title: 'Research Charter',
  scope: 'Scope description',
  outcomes: ['Outcome 1'],
  roles: [{ role: 'Lead', userId: USER_ID }],
  governance: { decisionProcess: 'consensus' },
  communication: { channels: ['email'] },
  timeline: { startDate: '2026-01-01', endDate: '2026-06-01' },
  funding: { amount: 1000, currency: 'USD' },
  ip: { ownership: 'institution' },
  data: { classification: 'confidential' },
  publication: { policy: 'open' },
  conduct: { code: 'standard' },
  acceptedTermVersions: { terms: 'v1' },
};

describe('ProjectChartersController', () => {
  let app: INestApplication;
  let service: jest.Mocked<ProjectChartersService>;
  let jwtGuard: { canActivate: jest.Mock };
  let rolesGuard: { canActivate: jest.Mock };
  let charterGuard: { canActivate: jest.Mock };

  beforeEach(async () => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      submit: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      archive: jest.fn(),
      remove: jest.fn(),
    } as unknown as jest.Mocked<ProjectChartersService>;

    jwtGuard = { canActivate: jest.fn().mockReturnValue(true) };
    rolesGuard = { canActivate: jest.fn().mockReturnValue(true) };
    charterGuard = { canActivate: jest.fn().mockReturnValue(true) };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [ProjectChartersController],
      providers: [
        { provide: ProjectChartersService, useValue: service },
        { provide: Reflector, useValue: new Reflector() },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(jwtGuard)
      .overrideGuard(RolesGuard)
      .useValue(rolesGuard)
      .overrideGuard(ProjectChartersGuard)
      .useValue(charterGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.use((req: any, _res: any, next: () => void) => {
      req.user = {
        id: USER_ID,
        tenantId: TENANT_A,
        roles: [UserRole.PROJECT_MANAGER],
      };
      next();
    });
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    jest.clearAllMocks();
  });

  describe('POST /project-charters', () => {
    it('creates a charter and returns 201 with the created resource', async () => {
      service.create.mockResolvedValue(baseCharter as any);

      const res = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('idempotency-key', 'idem-1')
        .send(createDto)
        .expect(201);

      expect(res.body).toMatchObject({
        id: CHARTER_ID,
        title: 'Research Charter',
        status: ProjectCharterStatus.DRAFT,
      });
      expect(service.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Research Charter' }),
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
        'idem-1',
      );
    });

    it('returns 400 for invalid input', async () => {
      const res = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .send({ title: '' })
        .expect(400);

      expect(res.body.message).toBeDefined();
      expect(service.create).not.toHaveBeenCalled();
    });

    it('rejects unknown fields via whitelist validation', async () => {
      await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .send({ ...createDto, unexpectedField: 'nope' })
        .expect(400);

      expect(service.create).not.toHaveBeenCalled();
    });

    it('propagates conflict errors from the service', async () => {
      service.create.mockRejectedValue(
        new ConflictException('Duplicate idempotency key'),
      );

      const res = await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .set('idempotency-key', 'idem-1')
        .send(createDto)
        .expect(409);

      expect(res.body.message).toContain('Duplicate idempotency key');
    });

    it('denies access when JWT guard rejects', async () => {
      jwtGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .send(createDto)
        .expect(403);

      expect(service.create).not.toHaveBeenCalled();
    });

    it('denies access when role guard rejects', async () => {
      rolesGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .post('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .send(createDto)
        .expect(403);

      expect(service.create).not.toHaveBeenCalled();
    });
  });

  describe('GET /project-charters', () => {
    it('returns a list scoped to the caller tenant', async () => {
      service.findAll.mockResolvedValue([baseCharter] as any);

      const res = await request(app.getHttpServer())
        .get('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .expect(200);

      expect(res.body).toHaveLength(1);
      expect(service.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: TENANT_A }),
      );
    });

    it('denies access when guard rejects', async () => {
      jwtGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .get('/project-charters')
        .set('x-tenant-id', TENANT_A)
        .expect(403);

      expect(service.findAll).not.toHaveBeenCalled();
    });
  });

  describe('GET /project-charters/:id', () => {
    it('returns a charter for the owning tenant', async () => {
      service.findOne.mockResolvedValue(baseCharter as any);

      const res = await request(app.getHttpServer())
        .get(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .expect(200);

      expect(res.body.id).toBe(CHARTER_ID);
      expect(service.findOne).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A }),
      );
    });

    it('returns 404 when charter is not found', async () => {
      service.findOne.mockRejectedValue(new NotFoundException('Not found'));

      await request(app.getHttpServer())
        .get(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .expect(404);
    });

    it('enforces tenant boundary by passing caller tenant to service', async () => {
      service.findOne.mockRejectedValue(new NotFoundException('Not found'));

      await request(app.getHttpServer())
        .get(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_B)
        .expect(404);

      expect(service.findOne).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A }),
      );
    });

    it('denies access when charter guard rejects', async () => {
      charterGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .get(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .expect(403);

      expect(service.findOne).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /project-charters/:id', () => {
    it('updates a charter and returns 200', async () => {
      const updated = { ...baseCharter, title: 'Updated Charter', version: 2 };
      service.update.mockResolvedValue(updated as any);

      const res = await request(app.getHttpServer())
        .patch(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .set('if-match', '1')
        .send({ title: 'Updated Charter' })
        .expect(200);

      expect(res.body.title).toBe('Updated Charter');
      expect(service.update).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ title: 'Updated Charter' }),
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
        '1',
      );
    });

    it('returns 409 for stale version transitions', async () => {
      service.update.mockRejectedValue(
        new ConflictException('Stale version'),
      );

      await request(app.getHttpServer())
        .patch(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .set('if-match', '0')
        .send({ title: 'Updated Charter' })
        .expect(409);
    });

    it('returns 400 for invalid update payload', async () => {
      await request(app.getHttpServer())
        .patch(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .send({ title: 123 })
        .expect(400);

      expect(service.update).not.toHaveBeenCalled();
    });

    it('denies access when role guard rejects', async () => {
      rolesGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .patch(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .send({ title: 'Updated Charter' })
        .expect(403);

      expect(service.update).not.toHaveBeenCalled();
    });
  });

  describe('POST /project-charters/:id/submit', () => {
    it('submits a charter and returns 200', async () => {
      const submitted = {
        ...baseCharter,
        status: ProjectCharterStatus.SUBMITTED,
      };
      service.submit.mockResolvedValue(submitted as any);

      const res = await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/submit`)
        .set('x-tenant-id', TENANT_A)
        .set('idempotency-key', 'submit-1')
        .expect(200);

      expect(res.body.status).toBe(ProjectCharterStatus.SUBMITTED);
      expect(service.submit).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
        'submit-1',
      );
    });

    it('returns 400 for invalid lifecycle transition', async () => {
      service.submit.mockRejectedValue(
        new BadRequestException('Invalid transition'),
      );

      await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/submit`)
        .set('x-tenant-id', TENANT_A)
        .expect(400);
    });

    it('denies access when role guard rejects', async () => {
      rolesGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/submit`)
        .set('x-tenant-id', TENANT_A)
        .expect(403);

      expect(service.submit).not.toHaveBeenCalled();
    });
  });

  describe('POST /project-charters/:id/approve', () => {
    it('approves a charter and returns 200', async () => {
      const approved = {
        ...baseCharter,
        status: ProjectCharterStatus.APPROVED,
      };
      service.approve.mockResolvedValue(approved as any);

      const res = await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/approve`)
        .set('x-tenant-id', TENANT_A)
        .set('idempotency-key', 'approve-1')
        .send({ comment: 'Looks good' })
        .expect(200);

      expect(res.body.status).toBe(ProjectCharterStatus.APPROVED);
      expect(service.approve).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
        'approve-1',
        expect.objectContaining({ comment: 'Looks good' }),
      );
    });

    it('returns 409 when already decided', async () => {
      service.approve.mockRejectedValue(
        new ConflictException('Charter already decided'),
      );

      await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/approve`)
        .set('x-tenant-id', TENANT_A)
        .send({ comment: 'Looks good' })
        .expect(409);
    });

    it('denies access when role guard rejects', async () => {
      rolesGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/approve`)
        .set('x-tenant-id', TENANT_A)
        .send({ comment: 'Looks good' })
        .expect(403);

      expect(service.approve).not.toHaveBeenCalled();
    });
  });

  describe('POST /project-charters/:id/reject', () => {
    it('rejects a charter and returns 200', async () => {
      const rejected = {
        ...baseCharter,
        status: ProjectCharterStatus.REJECTED,
      };
      service.reject.mockResolvedValue(rejected as any);

      const res = await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/reject`)
        .set('x-tenant-id', TENANT_A)
        .send({ reason: 'Incomplete scope' })
        .expect(200);

      expect(res.body.status).toBe(ProjectCharterStatus.REJECTED);
      expect(service.reject).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
        undefined,
        expect.objectContaining({ reason: 'Incomplete scope' }),
      );
    });

    it('returns 400 when reason is missing', async () => {
      await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/reject`)
        .set('x-tenant-id', TENANT_A)
        .send({})
        .expect(400);

      expect(service.reject).not.toHaveBeenCalled();
    });
  });

  describe('POST /project-charters/:id/archive', () => {
    it('archives a charter and returns 200', async () => {
      const archived = {
        ...baseCharter,
        status: ProjectCharterStatus.ARCHIVED,
      };
      service.archive.mockResolvedValue(archived as any);

      const res = await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/archive`)
        .set('x-tenant-id', TENANT_A)
        .expect(200);

      expect(res.body.status).toBe(ProjectCharterStatus.ARCHIVED);
      expect(service.archive).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
      );
    });

    it('denies access when role guard rejects', async () => {
      rolesGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .post(`/project-charters/${CHARTER_ID}/archive`)
        .set('x-tenant-id', TENANT_A)
        .expect(403);

      expect(service.archive).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /project-charters/:id', () => {
    it('removes a charter and returns 204', async () => {
      service.remove.mockResolvedValue(undefined as any);

      await request(app.getHttpServer())
        .delete(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .expect(204);

      expect(service.remove).toHaveBeenCalledWith(
        CHARTER_ID,
        expect.objectContaining({ tenantId: TENANT_A, userId: USER_ID }),
      );
    });

    it('denies access when role guard rejects', async () => {
      rolesGuard.canActivate.mockReturnValue(false);

      await request(app.getHttpServer())
        .delete(`/project-charters/${CHARTER_ID}`)
        .set('x-tenant-id', TENANT_A)
        .expect(403);

      expect(service.remove).not.toHaveBeenCalled();
    });
  });

  describe('authorization metadata', () => {
    it('does not mark controller as public', () => {
      const reflector = new Reflector();
      const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        ProjectChartersController,
      ]);
      expect(isPublic).toBeFalsy();
    });

    it('declares required roles on mutating handlers', () => {
      const reflector = new Reflector();
      const createRoles = reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
        ProjectChartersController.prototype.create,
        ProjectChartersController,
      ]);
      expect(createRoles).toBeDefined();
      expect(createRoles).not.toContain(UserRole.GUEST);
    });
  });
});