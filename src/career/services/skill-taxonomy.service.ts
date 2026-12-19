import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { snapshot } from '../../common/audit/audit-redaction';
import { SkillStatus, SkillTaxonomy, SkillTaxonomyDocument } from '../schemas/skill-taxonomy.schema';
import { CreateSkillTaxonomyDto, DeprecateSkillDto, ListSkillsQueryDto, UpdateSkillTaxonomyDto } from '../dto/skill-taxonomy.dto';

const TARGET = 'career_skill';
const AUDIT_FIELDS = [
  'name', 'slug', 'stableId', 'parentSkillId', 'aliases', 'status', 'replacedBySkillId', 'version',
] as const;

@Injectable()
export class SkillTaxonomyService {
  constructor(
    @InjectModel(SkillTaxonomy.name)
    private readonly skillModel: Model<SkillTaxonomyDocument>,
    private readonly auditService: AuditService,
  ) {}

  async create(dto: CreateSkillTaxonomyDto, audit?: AuditContext): Promise<SkillTaxonomy> {
    await this.assertParentExists(dto.parentSkillId);
    const normalized = this.normalize(dto);
    try {
      const doc = await new this.skillModel({
        ...normalized,
        status: SkillStatus.ACTIVE,
        version: 1,
        lastChangedBy: audit?.actorId ?? null,
        lastChangeReason: 'created',
      }).save();
      await this.auditService.record({
        action: AuditAction.CAREER_SKILL_CREATED,
        context: audit ?? systemAuditContext(),
        target: { type: TARGET, id: doc.id },
        before: null,
        after: snapshot(doc, AUDIT_FIELDS),
      });
      return doc;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException('A skill with the same stableId or slug already exists');
      }
      throw err;
    }
  }

  async list(query: ListSkillsQueryDto): Promise<SkillTaxonomy[]> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.parentSkillId) filter.parentSkillId = query.parentSkillId;
    if (query.q) {
      const q = query.q.trim();
      filter.$or = [
        { name: { $regex: this.escapeRegex(q), $options: 'i' } },
        { slug: { $regex: this.escapeRegex(q.toLowerCase()), $options: 'i' } },
        { aliases: { $elemMatch: { $regex: this.escapeRegex(q), $options: 'i' } } },
        { stableId: q },
      ];
    }
    return this.skillModel.find(filter).sort({ name: 1 }).limit(200).exec();
  }

  async get(id: string): Promise<SkillTaxonomy> {
    const doc = await this.skillModel.findById(id).exec();
    if (!doc) throw new NotFoundException('Skill not found');
    return doc;
  }

  async update(id: string, dto: UpdateSkillTaxonomyDto, audit?: AuditContext): Promise<SkillTaxonomy> {
    const existing = await this.skillModel.findById(id).exec();
    if (!existing) throw new NotFoundException('Skill not found');
    if (dto.stableId && dto.stableId !== existing.stableId) {
      throw new BadRequestException('stableId cannot be changed');
    }
    if (dto.parentSkillId !== undefined) await this.assertParentExists(dto.parentSkillId, id);
    if (dto.parentSkillId === id) throw new BadRequestException('A skill cannot be its own parent');

    const before = snapshot(existing, AUDIT_FIELDS);
    const normalized = this.normalize(dto);
    try {
      const updated = await this.skillModel
        .findOneAndUpdate(
          { _id: id, version: existing.version },
          { $set: { ...normalized, version: existing.version + 1, lastChangedBy: audit?.actorId ?? null, lastChangeReason: 'updated' } },
          { new: true },
        )
        .exec();
      if (!updated) throw new ConflictException('Skill was modified concurrently. Reload and retry.');
      await this.auditService.record({
        action: AuditAction.CAREER_SKILL_UPDATED,
        context: audit ?? systemAuditContext(),
        target: { type: TARGET, id },
        before,
        after: snapshot(updated, AUDIT_FIELDS),
      });
      return updated;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException('A skill with the same stableId or slug already exists');
      }
      throw err;
    }
  }

  async deprecate(id: string, dto: DeprecateSkillDto, audit?: AuditContext): Promise<SkillTaxonomy> {
    const existing = await this.skillModel.findById(id).exec();
    if (!existing) throw new NotFoundException('Skill not found');
    if (existing.status === SkillStatus.DEPRECATED) {
      throw new BadRequestException('Skill is already deprecated');
    }
    if (dto.replacedBySkillId) {
      if (dto.replacedBySkillId === id) throw new BadRequestException('Replacement skill cannot be the same skill');
      await this.assertParentExists(dto.replacedBySkillId); // reuse existence check
    }
    const before = snapshot(existing, AUDIT_FIELDS);
    const updated = await this.skillModel.findOneAndUpdate(
      { _id: id, version: existing.version, status: SkillStatus.ACTIVE },
      {
        $set: {
          status: SkillStatus.DEPRECATED,
          deprecationReason: dto.reason,
          replacedBySkillId: dto.replacedBySkillId ?? null,
          version: existing.version + 1,
          lastChangedBy: audit?.actorId ?? null,
          lastChangeReason: dto.reason,
        },
      },
      { new: true },
    ).exec();
    if (!updated) throw new ConflictException('Skill state changed concurrently. Reload and retry.');
    await this.auditService.record({
      action: AuditAction.CAREER_SKILL_DEPRECATED,
      context: audit ?? systemAuditContext(),
      target: { type: TARGET, id },
      before,
      after: snapshot(updated, AUDIT_FIELDS),
      reason: dto.reason,
    });
    return updated;
  }

  private normalize(dto: Partial<CreateSkillTaxonomyDto>): Partial<CreateSkillTaxonomyDto> {
    const out: any = { ...dto };
    if (typeof out.name === 'string') out.name = out.name.trim();
    if (typeof out.slug === 'string') out.slug = out.slug.trim().toLowerCase();
    if (typeof out.stableId === 'string') out.stableId = out.stableId.trim();
    if (Array.isArray(out.aliases)) out.aliases = [...new Set(out.aliases.map((a: string) => a.trim()).filter(Boolean))];
    if (Array.isArray(out.evidenceRequirements)) out.evidenceRequirements = [...new Set(out.evidenceRequirements.map((a: string) => a.trim()).filter(Boolean))];
    return out;
  }

  private async assertParentExists(parentSkillId?: string, selfId?: string): Promise<void> {
    if (!parentSkillId) return;
    if (selfId && parentSkillId === selfId) throw new BadRequestException('A skill cannot be its own parent');
    const parent = await this.skillModel.findById(parentSkillId).select('_id status').lean().exec();
    if (!parent) throw new BadRequestException('parentSkillId does not reference an existing skill');
    if ((parent as any).status === SkillStatus.DEPRECATED) {
      throw new BadRequestException('Cannot attach a skill to a deprecated parent');
    }
  }

  private escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}
