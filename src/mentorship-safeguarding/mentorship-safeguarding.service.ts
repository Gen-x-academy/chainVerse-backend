import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';
import { ReportConcernDto } from './dto/report-concern.dto';
import { TriageCaseDto } from './dto/triage-case.dto';
import { ApplyProtectiveMeasureDto } from './dto/apply-protective-measure.dto';
import {
  SafeguardingCase,
  SafeguardingCaseDocument,
  SafeguardingCaseStatus,
  SafeguardingSeverity,
} from './schemas/safeguarding-case.schema';

@Injectable()
export class MentorshipSafeguardingService {
  constructor(@InjectModel(SafeguardingCase.name) private readonly caseModel: Model<SafeguardingCaseDocument>) {}

  async reportConcern(reporterId: string, dto: ReportConcernDto) {
    if (reporterId === dto.subjectId) {
      throw new BadRequestException('Reporter and subject must be different users');
    }

    const severity = dto.severity ?? (dto.urgent ? SafeguardingSeverity.HIGH : SafeguardingSeverity.MEDIUM);
    const record = await this.caseModel.create({
      caseNumber: `SG-${randomUUID()}`,
      reporterId,
      subjectId: dto.subjectId,
      category: dto.category,
      severity,
      description: dto.description,
      evidenceReferences: dto.evidenceReferences ?? [],
      urgent: dto.urgent ?? false,
      status: SafeguardingCaseStatus.OPEN,
      audit: { createdAt: new Date().toISOString(), createdBy: reporterId, action: 'report_created' },
    });

    // Return non-sensitive receipt; do not expose internal assignment details.
    return {
      caseNumber: record.caseNumber,
      status: record.status,
      severity: record.severity,
      urgent: record.urgent,
      createdAt: (record as any).createdAt,
    };
  }

  async triageCase(caseNumber: string, actorId: string, dto: TriageCaseDto) {
    const record = await this.caseModel.findOne({ caseNumber });
    if (!record) throw new NotFoundException('Safeguarding case not found');

    record.assigneeId = dto.assigneeId;
    record.triageNotes = dto.triageNotes;
    record.status = dto.status ?? SafeguardingCaseStatus.TRIAGED;
    record.audit = {
      ...(record.audit ?? {}),
      triagedAt: new Date().toISOString(),
      triagedBy: actorId,
      assigneeId: dto.assigneeId,
      action: 'case_triaged',
    };
    await record.save();
    return record;
  }

  async applyProtectiveMeasure(caseNumber: string, actorId: string, dto: ApplyProtectiveMeasureDto) {
    if (!dto.measures?.length) throw new BadRequestException('At least one protective measure is required');
    const record = await this.caseModel.findOne({ caseNumber });
    if (!record) throw new NotFoundException('Safeguarding case not found');

    record.protectiveMeasures = Array.from(new Set([...(record.protectiveMeasures ?? []), ...dto.measures]));
    record.protectiveMeasuresExpiry = dto.expiresAt ? new Date(dto.expiresAt) : undefined;
    record.status = SafeguardingCaseStatus.ACTIONED;
    record.audit = {
      ...(record.audit ?? {}),
      protectiveMeasureAppliedAt: new Date().toISOString(),
      protectiveMeasureAppliedBy: actorId,
      reason: dto.reason,
      measures: record.protectiveMeasures,
      expiresAt: record.protectiveMeasuresExpiry?.toISOString() ?? null,
      action: 'protective_measure_applied',
    };
    await record.save();
    return record;
  }

  async getCase(caseNumber: string) {
    const record = await this.caseModel.findOne({ caseNumber }).lean();
    if (!record) throw new NotFoundException('Safeguarding case not found');
    return record;
  }
}
