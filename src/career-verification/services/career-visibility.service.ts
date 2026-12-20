import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { CareerVisibility, CareerVisibilityDocument, VisibilityAudience } from '../schemas/career-visibility.schema';
import { UpsertVisibilityDto } from '../dto/career-verification.dto';

const DEFAULTS = {
  experience: VisibilityAudience.RECRUITERS,
  education: VisibilityAudience.RECRUITERS,
  skills: VisibilityAudience.PUBLIC,
  portfolio: VisibilityAudience.PUBLIC,
  availability: VisibilityAudience.RECRUITERS,
  location: VisibilityAudience.RECRUITERS,
  contact: VisibilityAudience.PRIVATE,
  opportunitySeekingStatus: VisibilityAudience.RECRUITERS,
};

@Injectable()
export class CareerVisibilityService {
  constructor(
    @InjectModel(CareerVisibility.name) private readonly model: Model<CareerVisibilityDocument>,
    private readonly audit: AuditService,
  ) {}

  async getMine(userId: string) {
    const doc = await this.model.findOne({ userId }).exec();
    if (doc) return doc;
    return new this.model({ userId, fields: DEFAULTS, version: 1 }).save();
  }

  async upsertMine(userId: string, dto: UpsertVisibilityDto, ctx?: AuditContext) {
    const existing = await this.model.findOne({ userId }).exec();
    const nextFields = { ...(existing?.fields?.toObject?.() ?? existing?.fields ?? DEFAULTS), ...dto };
    if (!existing) {
      const created = await new this.model({ userId, fields: nextFields, version: 1, lastChangedBy: userId }).save();
      await this.audit.record({ action: AuditAction.CAREER_VISIBILITY_UPDATED, context: ctx ?? systemAuditContext(), target: { type: 'career_visibility', id: created.id }, before: null, after: { version: 1 } });
      return created;
    }
    const updated = await this.model.findOneAndUpdate(
      { _id: existing._id, version: existing.version },
      { $set: { fields: nextFields, version: existing.version + 1, lastChangedBy: userId } },
      { new: true },
    ).exec();
    if (!updated) throw new Error('Concurrent visibility update; retry'); // simple conflict
    await this.audit.record({ action: AuditAction.CAREER_VISIBILITY_UPDATED, context: ctx ?? systemAuditContext(), target: { type: 'career_visibility', id: updated.id }, before: { version: existing.version }, after: { version: updated.version } });
    return updated;
  }
}
