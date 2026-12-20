import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { ProjectChartersService } from './project-charters.service';
import { ProjectCharter, ProjectCharterStatus } from './entities/project-charter.entity';
import { ProjectCharterVersion } from './entities/project-charter-version.entity';
import { ProjectCharterAudit } from './entities/project-charter-audit.entity';
import { TermsService } from '../terms/terms.service';
import { ConductService } from '../conduct/conduct.service';
import { AuditService } from '../audit/audit.service';
import { CreateProjectCharterDto } from './dto/create-project-charter.dto';
import { UpdateProjectCharterDto } from './dto/update-project-charter.dto';
import { TransitionProjectCharterDto } from './dto/transition-project-charter.dto';

const TENANT_ID = 'tenant-1';
const ACTOR_ID = 'actor-1';
const CHARTER_ID = 'charter-1';

const baseCreateDto = (): CreateProjectCharterDto =>
  ({
    title: 'Open Research Charter',
    summary: 'A charter describing scope and outcomes.',
    scope: {
      inScope: ['data collection', 'analysis'],
      outOfScope: ['commercial exploitation'],
    },
    outcomes: ['publish findings', 'open dataset'],
    roles: [
      { role: 'principal_investigator', userId: 'user-1' },
      { role: 'data_steward', userId: 'user-2' },
    ],
    governance: {
      decisionMaking: 'consensus',
      escalationPath: 'steering-committee',
    },
    communication: {
      cadence: 'biweekly',
      channels: ['email', 'forum'],
    },
    timeline: {
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      milestones: [{ name: 'kickoff', date: '2026-01-15' }],
    },
    funding: {
      sources: [{ name: 'grant-a', amount: 10000, currency: 'USD' }],
    },
    ip: {
      ownership: 'institution',
      license: 'CC-BY-4.0',
    },
    data: {
      classification: 'internal',
      retentionPeriod: '5y',
    },
    publication: {
      policy: 'open-access',
      embargoMonths: 6,
    },
    conduct: {
      codeOfConductVersion: 'v2',
      reportingContact: 'conduct@example.org',
    },
    acceptedTermVersions: {
      termsOfService: 'v3',
      privacyPolicy: 'v4',
    },
  }) as CreateProjectCharterDto;

describe('ProjectChartersService', () => {
  let service: ProjectChartersService;
  let charterRepo: jest.Mocked<Repository<ProjectCharter>>;
  let versionRepo: jest.Mocked<Repository<ProjectCharterVersion>>;
  let auditRepo: jest.Mocked<Repository<ProjectCharterAudit>>;
  let termsService: jest.Mocked<TermsService>;
  let conductService: jest.Mocked<ConductService>;
  let auditService: jest.Mocked<AuditService>;
  let dataSource: jest.Mocked<DataSource>;

  const buildCharter = (overrides: Partial<ProjectCharter> = {}): ProjectCharter =>
    ({
      id: CHARTER_ID,
      tenantId: TENANT_ID,
      title: 'Open Research Charter',
      summary: 'A charter describing scope and outcomes.',
      status: ProjectCharterStatus.DRAFT,
      version: 1,
      createdBy: ACTOR_ID,
      updatedBy: ACTOR_ID,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      deletedAt: null,
      ...overrides,
    }) as ProjectCharter;

  beforeEach(async () => {
    charterRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProjectCharter>>;

    versionRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
      create: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProjectCharterVersion>>;

    auditRepo = {
      find: jest.fn(),
      save: jest.fn(),
      create: jest.fn(),
    } as unknown as jest.Mocked<Repository<ProjectCharterAudit>>;

    termsService = {
      getCurrentVersion: jest.fn(),
      isVersionAccepted: jest.fn(),
    } as unknown as jest.Mocked<TermsService>;

    conductService = {
      getCurrentCodeVersion: jest.fn(),
      validateAcceptance: jest.fn(),
    } as unknown as jest.Mocked<ConductService>;

    auditService = {
      record: jest.fn(),
    } as unknown as jest.Mocked<AuditService>;

    dataSource = {
      transaction: jest.fn(),
    } as unknown as jest.Mocked<DataSource>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectChartersService,
        { provide: getRepositoryToken(ProjectCharter), useValue: charterRepo },
        { provide: getRepositoryToken(ProjectCharterVersion), useValue: versionRepo },
        { provide: getRepositoryToken(ProjectCharterAudit), useValue: auditRepo },
        { provide: TermsService, useValue: termsService },
        { provide: ConductService, useValue: conductService },
        { provide: AuditService, useValue: auditService },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<ProjectChartersService>(ProjectChartersService);

    termsService.getCurrentVersion.mockResolvedValue('v3' as any);
    termsService.isVersionAccepted.mockResolvedValue(true as any);
    conductService.getCurrentCodeVersion.mockResolvedValue('v2' as any);
    conductService.validateAcceptance.mockResolvedValue(true as any);
    auditService.record.mockResolvedValue(undefined as any);

    dataSource.transaction.mockImplementation(async (cb: any) => {
      const manager = {
        getRepository: (entity: any) => {
          if (entity === ProjectCharter) return charterRepo;
          if (entity === ProjectCharterVersion) return versionRepo;
          if (entity === ProjectCharterAudit) return auditRepo;
          return charterRepo;
        },
      };
      return cb(manager);
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('creates a charter with all required sections and records an audit entry', async () => {
      const dto = baseCreateDto();
      const created = buildCharter();

      charterRepo.create.mockReturnValue(created);
      charterRepo.save.mockResolvedValue(created);
      versionRepo.create.mockReturnValue({ id: 'v-1' } as any);
      versionRepo.save.mockResolvedValue({ id: 'v-1' } as any);

      const result = await service.create(TENANT_ID, ACTOR_ID, dto, 'idem-key-1');

      expect(result).toBeDefined();
      expect(result.id).toBe(CHARTER_ID);
      expect(charterRepo.save).toHaveBeenCalledTimes(1);
      expect(versionRepo.save).toHaveBeenCalledTimes(1);
      expect(auditService.record).toHaveBeenCalledTimes(1);

      const auditCall = auditService.record.mock.calls[0][0];
      expect(auditCall.action).toBe('project_charter.created');
      expect(auditCall.tenantId).toBe(TENANT_ID);
      expect(auditCall.actorId).toBe(ACTOR_ID);
      expect(auditCall.resourceId).toBe(CHARTER_ID);
    });

    it('rejects creation when a required section is missing', async () => {
      const dto = baseCreateDto();
      delete (dto as any).governance;

      await expect(service.create(TENANT_ID, ACTOR_ID, dto, 'idem-key-2')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(charterRepo.save).not.toHaveBeenCalled();
    });

    it('rejects creation when scope is empty', async () => {
      const dto = baseCreateDto();
      dto.scope = { inScope: [], outOfScope: [] } as any;

      await expect(service.create(TENANT_ID, ACTOR_ID, dto, 'idem-key-3')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects creation when timeline end precedes start', async () => {
      const dto = baseCreateDto();
      dto.timeline = {
        startDate: '2026-12-31',
        endDate: '2026-01-01',
        milestones: [],
      } as any;

      await expect(service.create(TENANT_ID, ACTOR_ID, dto, 'idem-key-4')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('replays an idempotent create request without duplicating side effects', async () => {
      const dto = baseCreateDto();
      const created = buildCharter();

      charterRepo.create.mockReturnValue(created);
      charterRepo.save.mockResolvedValue(created);
      versionRepo.create.mockReturnValue({ id: 'v-1' } as any);
      versionRepo.save.mockResolvedValue({ id: 'v-1' } as any);

      const first = await service.create(TENANT_ID, ACTOR_ID, dto, 'idem-replay');
      const second = await service.create(TENANT_ID, ACTOR_ID, dto, 'idem-replay');

      expect(second.id).toBe(first.id);
      expect(charterRepo.save).toHaveBeenCalledTimes(1);
      expect(auditService.record).toHaveBeenCalledTimes(1);
    });

    it('propagates dependency failure from terms service', async () => {
      termsService.getCurrentVersion.mockRejectedValue(new Error('terms unavailable'));
      const dto = baseCreateDto();

      await expect(service.create(TENANT_ID, ACTOR_ID, dto, 'idem-terms-fail')).rejects.toThrow(
        'terms unavailable',
      );
      expect(charterRepo.save).not.toHaveBeenCalled();
    });

    it('propagates dependency failure from conduct service', async () => {
      conductService.getCurrentCodeVersion.mockRejectedValue(new Error('conduct unavailable'));
      const dto = baseCreateDto();

      await expect(service.create(TENANT_ID, ACTOR_ID, dto, 'idem-conduct-fail')).rejects.toThrow(
        'conduct unavailable',
      );
      expect(charterRepo.save).not.toHaveBeenCalled();
    });

    it('rejects creation when accepted term versions are stale', async () => {
      termsService.getCurrentVersion.mockResolvedValue('v9' as any);
      termsService.isVersionAccepted.mockResolvedValue(false as any);
      const dto = baseCreateDto();

      await expect(service.create(TENANT_ID, ACTOR_ID, dto, 'idem-stale-terms')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(charterRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('returns a charter scoped to the tenant', async () => {
      const charter = buildCharter();
      charterRepo.findOne.mockResolvedValue(charter);

      const result = await service.findOne(TENANT_ID, CHARTER_ID);

      expect(result).toEqual(charter);
      expect(charterRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: CHARTER_ID, tenantId: TENANT_ID }) }),
      );
    });

    it('throws NotFoundException when charter does not exist in tenant', async () => {
      charterRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne(TENANT_ID, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update', () => {
    it('updates a draft charter and increments version', async () => {
      const charter = buildCharter();
      charterRepo.findOne.mockResolvedValue(charter);
      charterRepo.save.mockImplementation(async (c: any) => c);
      versionRepo.create.mockReturnValue({ id: 'v-2' } as any);
      versionRepo.save.mockResolvedValue({ id: 'v-2' } as any);

      const dto: UpdateProjectCharterDto = { title: 'Updated Title' } as UpdateProjectCharterDto;
      const result = await service.update(TENANT_ID, CHARTER_ID, ACTOR_ID, dto, 1);

      expect(result.title).toBe('Updated Title');
      expect(result.version).toBe(2);
      expect(auditService.record).toHaveBeenCalledTimes(1);
    });

    it('rejects update with stale optimistic concurrency version', async () => {
      const charter = buildCharter({ version: 3 });
      charterRepo.findOne.mockResolvedValue(charter);

      const dto: UpdateProjectCharterDto = { title: 'Updated Title' } as UpdateProjectCharterDto;

      await expect(service.update(TENANT_ID, CHARTER_ID, ACTOR_ID, dto, 1)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(charterRepo.save).not.toHaveBeenCalled();
    });

    it('rejects update when charter is not in draft status', async () => {
      const charter = buildCharter({ status: ProjectCharterStatus.ACTIVE });
      charterRepo.findOne.mockResolvedValue(charter);

      const dto: UpdateProjectCharterDto = { title: 'Updated Title' } as UpdateProjectCharterDto;

      await expect(service.update(TENANT_ID, CHARTER_ID, ACTOR_ID, dto, 1)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rejects update with invalid section data', async () => {
      const charter = buildCharter();
      charterRepo.findOne.mockResolvedValue(charter);

      const dto: UpdateProjectCharterDto = {
        timeline: { startDate: '2026-12-31', endDate: '2026-01-01', milestones: [] },
      } as any;

      await expect(service.update(TENANT_ID, CHARTER_ID, ACTOR_ID, dto, 1)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('transition', () => {
    it('transitions a draft charter to active', async () => {
      const charter = buildCharter({ status: ProjectCharterStatus.DRAFT });
      charterRepo.findOne.mockResolvedValue(charter);
      charterRepo.save.mockImplementation(async (c: any) => c);

      const dto: TransitionProjectCharterDto = {
        toStatus: ProjectCharterStatus.ACTIVE,
        expectedVersion: 1,
      } as TransitionProjectCharterDto;

      const result = await service.transition(TENANT_ID, CHARTER_ID, ACTOR_ID, dto);

      expect(result.status).toBe(ProjectCharterStatus.ACTIVE);
      expect(result.version).toBe(2);
      expect(auditService.record).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid lifecycle transition', async () => {
      const charter = buildCharter({ status: ProjectCharterStatus.ARCHIVED });
      charterRepo.findOne.mockResolvedValue(charter);

      const dto: TransitionProjectCharterDto = {
        toStatus: ProjectCharterStatus.ACTIVE,
        expectedVersion: 1,
      } as TransitionProjectCharterDto;

      await expect(service.transition(TENANT_ID, CHARTER_ID, ACTOR_ID, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(charterRepo.save).not.toHaveBeenCalled();
    });

    it('rejects a stale transition with optimistic concurrency conflict', async () => {
      const charter = buildCharter({ status: ProjectCharterStatus.DRAFT, version: 4 });
      charterRepo.findOne.mockResolvedValue(charter);

      const dto: TransitionProjectCharterDto = {
        toStatus: ProjectCharterStatus.ACTIVE,
        expectedVersion: 1,
      } as TransitionProjectCharterDto;

      await expect(service.transition(TENANT_ID, CHARTER_ID, ACTOR_ID, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('replays an idempotent transition without duplicating audit records', async () => {
      const charter = buildCharter({ status: ProjectCharterStatus.DRAFT });
      charterRepo.findOne.mockResolvedValue(charter);
      charterRepo.save.mockImplementation(async (c: any) => c);

      const dto: TransitionProjectCharterDto = {
        toStatus: ProjectCharterStatus.ACTIVE,
        expectedVersion: 1,
        idempotencyKey: 'transition-idem-1',
      } as TransitionProjectCharterDto;

      const first = await service.transition(TENANT_ID, CHARTER_ID, ACTOR_ID, dto);
      const second = await service.transition(TENANT_ID, CHARTER_ID, ACTOR_ID, dto);

      expect(second.status).toBe(first.status);
      expect(auditService.record).toHaveBeenCalledTimes(1);
    });

    it('rejects transition when charter is not found', async () => {
      charterRepo.findOne.mockResolvedValue(null);

      const dto: TransitionProjectCharterDto = {
        toStatus: ProjectCharterStatus.ACTIVE,
        expectedVersion: 1,
      } as TransitionProjectCharterDto;

      await expect(service.transition(TENANT_ID, 'missing', ACTOR_ID, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('audit privacy', () => {
    it('records audit entries without private payloads', async () => {
      const dto = baseCreateDto();
      (dto as any).conduct = {
        codeOfConductVersion: 'v2',
        reportingContact: 'private-contact@example.org',
      };
      (dto as any).funding = {
        sources: [{ name: 'grant-a', amount: 10000, currency: 'USD', accountNumber: 'SECRET-123' }],
      };

      const created = buildCharter();
      charterRepo.create.mockReturnValue(created);
      charterRepo.save.mockResolvedValue(created);
      versionRepo.create.mockReturnValue({ id: 'v-1' } as any);
      versionRepo.save.mockResolvedValue({ id: 'v-1' } as any);

      await service.create(TENANT_ID, ACTOR_ID, dto, 'idem-audit-privacy');

      expect(auditService.record).toHaveBeenCalledTimes(1);
      const auditCall = auditService.record.mock.calls[0][0];
      const serialized = JSON.stringify(auditCall);

      expect(serialized).not.toContain('SECRET-123');
      expect(serialized).not.toContain('private-contact@example.org');
      expect(auditCall.metadata).toBeDefined();
      expect(auditCall.metadata).not.toHaveProperty('funding');
      expect(auditCall.metadata).not.toHaveProperty('conduct');
    });
  });
});