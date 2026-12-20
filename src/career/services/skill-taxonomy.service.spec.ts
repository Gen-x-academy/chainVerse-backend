import { BadRequestException, ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AuditService } from '../../common/audit/audit.service';
import { SkillTaxonomyService } from './skill-taxonomy.service';
import { SkillTaxonomy, SkillStatus } from '../schemas/skill-taxonomy.schema';

describe('SkillTaxonomyService', () => {
  let service: SkillTaxonomyService;
  const audit = { record: jest.fn().mockResolvedValue(null) };
  const model: any = jest.fn();
  model.find = jest.fn();
  model.findById = jest.fn();
  model.findOneAndUpdate = jest.fn();

  const doc = (over: any = {}) => ({
    id: 'skill-1',
    name: 'Solidity',
    slug: 'solidity',
    stableId: 'skill_solidity',
    parentSkillId: null,
    aliases: ['sol'],
    status: SkillStatus.ACTIVE,
    version: 1,
    ...over,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        SkillTaxonomyService,
        { provide: getModelToken(SkillTaxonomy.name), useValue: model },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get(SkillTaxonomyService);
  });

  it('rejects parent=self', async () => {
    await expect(service.update('a', { parentSkillId: 'a' } as any, { actorId: 'u' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents stableId change', async () => {
    model.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(doc()) });
    await expect(service.update('skill-1', { stableId: 'new' } as any, { actorId: 'u' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('deprecates active skill with version conflict handling', async () => {
    const existing = doc();
    model.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(existing) });
    model.findOneAndUpdate.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.deprecate('skill-1', { reason: 'old' }, { actorId: 'u' } as any)).rejects.toBeInstanceOf(ConflictException);
  });
});
