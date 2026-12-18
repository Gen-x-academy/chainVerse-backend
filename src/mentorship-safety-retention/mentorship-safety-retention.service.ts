import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ApplyLegalHoldDto } from './dto/apply-legal-hold.dto';
import { ReleaseLegalHoldDto } from './dto/release-legal-hold.dto';
import {
  SafetyLegalHold,
  SafetyLegalHoldDocument,
  SafetyRecordCategory,
} from './schemas/safety-legal-hold.schema';

export const RETENTION_WINDOWS_DAYS: Record<SafetyRecordCategory, number> = {
  [SafetyRecordCategory.REPORT]: 365 * 3,
  [SafetyRecordCategory.EVIDENCE]: 365 * 3,
  [SafetyRecordCategory.MESSAGE]: 365,
  [SafetyRecordCategory.RECORDING]: 180,
};

@Injectable()
export class MentorshipSafetyRetentionService {
  constructor(@InjectModel(SafetyLegalHold.name) private readonly holdModel: Model<SafetyLegalHoldDocument>) {}

  getRetentionPolicy() {
    return Object.entries(RETENTION_WINDOWS_DAYS).map(([category, days]) => ({
      category,
      retentionDays: days,
      actionAfterExpiry: 'delete_or_anonymize',
      legalHoldBlocksDeletion: true,
    }));
  }

  async applyHold(actorId: string, dto: ApplyLegalHoldDto) {
    const existing = await this.holdModel.findOne({ category: dto.category, recordId: dto.recordId, active: true });
    if (existing) return { hold: existing, idempotent: true };

    const hold = await this.holdModel.create({
      category: dto.category,
      recordId: dto.recordId,
      reason: dto.reason,
      placedBy: actorId,
      active: true,
      audit: { placedAt: new Date().toISOString(), placedBy: actorId, action: 'legal_hold_applied' },
    });
    return { hold, idempotent: false };
  }

  async releaseHold(holdId: string, actorId: string, dto: ReleaseLegalHoldDto) {
    const hold = await this.holdModel.findById(holdId);
    if (!hold) throw new NotFoundException('Legal hold not found');
    if (!hold.active) return { hold, idempotent: true };

    hold.active = false;
    hold.releasedBy = actorId;
    hold.releasedAt = new Date();
    hold.audit = {
      ...(hold.audit ?? {}),
      releasedAt: hold.releasedAt.toISOString(),
      releasedBy: actorId,
      releaseReason: dto.reason,
      action: 'legal_hold_released',
    };
    await hold.save();
    return { hold, idempotent: false };
  }

  async assertNotOnHold(category: SafetyRecordCategory, recordId: string) {
    const hold = await this.holdModel.findOne({ category, recordId, active: true }).lean();
    if (hold) {
      throw new BadRequestException('Record is under legal hold and cannot be deleted or anonymized');
    }
  }

  async listActiveHolds(category?: SafetyRecordCategory) {
    const filter: Record<string, unknown> = { active: true };
    if (category) filter.category = category;
    return this.holdModel.find(filter).sort({ createdAt: -1 }).lean();
  }
}
