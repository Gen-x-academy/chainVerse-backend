import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as request from 'supertest';
import { TeamMembershipController } from './team-membership.controller';
import { TeamMembershipService } from './team-membership.service';
import { TeamMembershipRole } from './entities/team-membership.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { IdempotencyInterceptor } from '../common/interceptors/idempotency.interceptor';
import { HttpExceptionFilter } from '../common/filters/http-exception.filter';
import { ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const TEAM_ID = '22222222-2222-4222-8222-222222222222';
const MEMBERSHIP_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';
const IDEMPOTENCY_KEY = '55555555-5555-4555-8555-555555555555';

describe('TeamMembershipController', () => {
  let app: INestApplication;
  let service: jest.Mocked<TeamMembershipService>;

  const mockService = {
    joinTeam: jest.fn(),
    leaveTeam: jest.fn(),
    removeMember: jest.fn(),
    changeRole: jest.fn(),
    substituteMember: jest.fn(),
    listMembers: jest.fn(),
    getMembership: jest.fn(),
  };

  const mockJwtAuthGuard = {
    canActivate: jest.fn(() => true),
  };

  const mockRolesGuard = {
    canActivate: jest.fn(() => true),
  };

  const mockTenantGuard = {
    canActivate: jest.fn((context) => {
      const req = context.switchToHttp().getRequest();
      return Boolean(req.headers['x-tenant-id']);
    }),
  };

  const mockIdempotencyInterceptor = {
    intercept: jest.fn((context, next) => next.handle()),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [TeamMembershipController],
      providers: [
        { provide: TeamMembershipService, useValue: mockService },
        { provide: Reflector, useValue: new Reflector() },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(mockJwtAuthGuard)
      .overrideGuard(RolesGuard)
      .useValue(mockRolesGuard)
      .overrideGuard(TenantGuard)
      .useValue(mockTenantGuard)
      .overrideInterceptor(IdempotencyInterceptor)
      .useValue(mockIdempotencyInterceptor)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /teams/:teamId/memberships (join)', () => {
    it('should join a team with valid payload and idempotency key', async () => {
      const responseBody = {
        id: MEMBERSHIP_ID,
        teamId: TEAM_ID,
        userId: USER_ID,
        role: TeamMembershipRole.MEMBER,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      };
      mockService.joinTeam.mockResolvedValue(responseBody as any);

      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER });

      expect(res.status).toBe(HttpStatus.CREATED);
      expect(res.body).toEqual(responseBody);
      expect(mockService.joinTeam).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: TEAM_ID,
          tenantId: TENANT_ID,
          userId: USER_ID,
          role: TeamMembershipRole.MEMBER,
        }),
        IDEMPOTENCY_KEY,
      );
    });

    it('should reject invalid DTO payload with 400', async () => {
      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: 'not-a-uuid', role: 'INVALID_ROLE' });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.joinTeam).not.toHaveBeenCalled();
    });

    it('should reject unknown fields with 400', async () => {
      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER, extraField: 'x' });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.joinTeam).not.toHaveBeenCalled();
    });

    it('should reject missing tenant header with 403', async () => {
      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.joinTeam).not.toHaveBeenCalled();
    });

    it('should reject missing idempotency key with 400', async () => {
      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.joinTeam).not.toHaveBeenCalled();
    });

    it('should map ConflictException to 409', async () => {
      mockService.joinTeam.mockRejectedValue(
        new ConflictException('Membership already exists'),
      );

      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER });

      expect(res.status).toBe(HttpStatus.CONFLICT);
    });

    it('should map ForbiddenException to 403', async () => {
      mockService.joinTeam.mockRejectedValue(
        new ForbiddenException('Not allowed to join this team'),
      );

      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
    });

    it('should deny by default when auth guard rejects', async () => {
      mockJwtAuthGuard.canActivate.mockReturnValueOnce(false);

      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ userId: USER_ID, role: TeamMembershipRole.MEMBER });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.joinTeam).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /teams/:teamId/memberships/:membershipId (leave)', () => {
    it('should allow a member to leave', async () => {
      mockService.leaveTeam.mockResolvedValue({ success: true } as any);

      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY);

      expect(res.status).toBe(HttpStatus.OK);
      expect(mockService.leaveTeam).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: TEAM_ID,
          membershipId: MEMBERSHIP_ID,
          tenantId: TENANT_ID,
        }),
        IDEMPOTENCY_KEY,
      );
    });

    it('should reject invalid membershipId with 400', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/not-a-uuid`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY);

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.leaveTeam).not.toHaveBeenCalled();
    });

    it('should map NotFoundException to 404', async () => {
      mockService.leaveTeam.mockRejectedValue(
        new NotFoundException('Membership not found'),
      );

      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY);

      expect(res.status).toBe(HttpStatus.NOT_FOUND);
    });
  });

  describe('DELETE /teams/:teamId/memberships/:membershipId/remove (removal)', () => {
    it('should remove a member with valid payload', async () => {
      mockService.removeMember.mockResolvedValue({ success: true } as any);

      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/remove`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ reason: 'Policy violation' });

      expect(res.status).toBe(HttpStatus.OK);
      expect(mockService.removeMember).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: TEAM_ID,
          membershipId: MEMBERSHIP_ID,
          tenantId: TENANT_ID,
          reason: 'Policy violation',
        }),
        IDEMPOTENCY_KEY,
      );
    });

    it('should reject removal without tenant header', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/remove`)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ reason: 'Policy violation' });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.removeMember).not.toHaveBeenCalled();
    });

    it('should deny by default when roles guard rejects', async () => {
      mockRolesGuard.canActivate.mockReturnValueOnce(false);

      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/remove`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ reason: 'Policy violation' });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.removeMember).not.toHaveBeenCalled();
    });

    it('should map ForbiddenException when removing owner', async () => {
      mockService.removeMember.mockRejectedValue(
        new ForbiddenException('Cannot remove team owner'),
      );

      const res = await request(app.getHttpServer())
        .delete(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/remove`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ reason: 'Policy violation' });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
    });
  });

  describe('PATCH /teams/:teamId/memberships/:membershipId/role (role change)', () => {
    it('should change role with valid payload', async () => {
      const responseBody = {
        id: MEMBERSHIP_ID,
        role: TeamMembershipRole.ADMIN,
      };
      mockService.changeRole.mockResolvedValue(responseBody as any);

      const res = await request(app.getHttpServer())
        .patch(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/role`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ role: TeamMembershipRole.ADMIN });

      expect(res.status).toBe(HttpStatus.OK);
      expect(res.body).toEqual(responseBody);
      expect(mockService.changeRole).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: TEAM_ID,
          membershipId: MEMBERSHIP_ID,
          tenantId: TENANT_ID,
          role: TeamMembershipRole.ADMIN,
        }),
        IDEMPOTENCY_KEY,
      );
    });

    it('should reject invalid role with 400', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/role`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ role: 'SUPER_DUPER_ADMIN' });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.changeRole).not.toHaveBeenCalled();
    });

    it('should reject missing idempotency key with 400', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/role`)
        .set('x-tenant-id', TENANT_ID)
        .send({ role: TeamMembershipRole.ADMIN });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.changeRole).not.toHaveBeenCalled();
    });

    it('should map ConflictException on stale role change', async () => {
      mockService.changeRole.mockRejectedValue(
        new ConflictException('Stale membership version'),
      );

      const res = await request(app.getHttpServer())
        .patch(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/role`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({ role: TeamMembershipRole.ADMIN });

      expect(res.status).toBe(HttpStatus.CONFLICT);
    });
  });

  describe('POST /teams/:teamId/memberships/:membershipId/substitute (substitution)', () => {
    it('should substitute a member with valid payload', async () => {
      const responseBody = {
        id: MEMBERSHIP_ID,
        substitutedBy: USER_ID,
        effectiveFrom: '2026-02-01T00:00:00.000Z',
      };
      mockService.substituteMember.mockResolvedValue(responseBody as any);

      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/substitute`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({
          substituteUserId: USER_ID,
          effectiveFrom: '2026-02-01T00:00:00.000Z',
        });

      expect(res.status).toBe(HttpStatus.CREATED);
      expect(res.body).toEqual(responseBody);
      expect(mockService.substituteMember).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: TEAM_ID,
          membershipId: MEMBERSHIP_ID,
          tenantId: TENANT_ID,
          substituteUserId: USER_ID,
        }),
        IDEMPOTENCY_KEY,
      );
    });

    it('should reject invalid effective date with 400', async () => {
      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/substitute`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({
          substituteUserId: USER_ID,
          effectiveFrom: 'not-a-date',
        });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.substituteMember).not.toHaveBeenCalled();
    });

    it('should reject missing tenant header with 403', async () => {
      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/substitute`)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({
          substituteUserId: USER_ID,
          effectiveFrom: '2026-02-01T00:00:00.000Z',
        });

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.substituteMember).not.toHaveBeenCalled();
    });

    it('should map ConflictException on overlapping substitution', async () => {
      mockService.substituteMember.mockRejectedValue(
        new ConflictException('Overlapping substitution window'),
      );

      const res = await request(app.getHttpServer())
        .post(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}/substitute`)
        .set('x-tenant-id', TENANT_ID)
        .set('idempotency-key', IDEMPOTENCY_KEY)
        .send({
          substituteUserId: USER_ID,
          effectiveFrom: '2026-02-01T00:00:00.000Z',
        });

      expect(res.status).toBe(HttpStatus.CONFLICT);
    });
  });

  describe('GET /teams/:teamId/memberships (list)', () => {
    it('should list members for a tenant', async () => {
      const responseBody = [
        { id: MEMBERSHIP_ID, userId: USER_ID, role: TeamMembershipRole.MEMBER },
      ];
      mockService.listMembers.mockResolvedValue(responseBody as any);

      const res = await request(app.getHttpServer())
        .get(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID);

      expect(res.status).toBe(HttpStatus.OK);
      expect(res.body).toEqual(responseBody);
      expect(mockService.listMembers).toHaveBeenCalledWith(
        expect.objectContaining({
          teamId: TEAM_ID,
          tenantId: TENANT_ID,
        }),
      );
    });

    it('should reject missing tenant header with 403', async () => {
      const res = await request(app.getHttpServer()).get(
        `/teams/${TEAM_ID}/memberships`,
      );

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.listMembers).not.toHaveBeenCalled();
    });

    it('should deny by default when auth guard rejects', async () => {
      mockJwtAuthGuard.canActivate.mockReturnValueOnce(false);

      const res = await request(app.getHttpServer())
        .get(`/teams/${TEAM_ID}/memberships`)
        .set('x-tenant-id', TENANT_ID);

      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(mockService.listMembers).not.toHaveBeenCalled();
    });
  });

  describe('GET /teams/:teamId/memberships/:membershipId (get)', () => {
    it('should get a membership', async () => {
      const responseBody = {
        id: MEMBERSHIP_ID,
        userId: USER_ID,
        role: TeamMembershipRole.MEMBER,
      };
      mockService.getMembership.mockResolvedValue(responseBody as any);

      const res = await request(app.getHttpServer())
        .get(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}`)
        .set('x-tenant-id', TENANT_ID);

      expect(res.status).toBe(HttpStatus.OK);
      expect(res.body).toEqual(responseBody);
    });

    it('should map NotFoundException to 404', async () => {
      mockService.getMembership.mockRejectedValue(
        new NotFoundException('Membership not found'),
      );

      const res = await request(app.getHttpServer())
        .get(`/teams/${TEAM_ID}/memberships/${MEMBERSHIP_ID}`)
        .set('x-tenant-id', TENANT_ID);

      expect(res.status).toBe(HttpStatus.NOT_FOUND);
    });

    it('should reject invalid membershipId with 400', async () => {
      const res = await request(app.getHttpServer())
        .get(`/teams/${TEAM_ID}/memberships/not-a-uuid`)
        .set('x-tenant-id', TENANT_ID);

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
      expect(mockService.getMembership).not.toHaveBeenCalled();
    });
  });
});