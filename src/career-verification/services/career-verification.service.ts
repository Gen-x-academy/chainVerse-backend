import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { Role } from '../../common/enums/role.enum';
import { OrganizationRole } from '../../common/enums/organization-role.enum';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';
import { CareerVerification, CareerVerificationDocument, VerificationStatus, VerificationSubjectType } from '../schemas/career-verification.schema';
import { ReviewVerificationDto, SubmitVerificationDto } from '../dto/career-verification.dto';

const TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  [VerificationStatus.PENDING]: [VerificationStatus.VERIFIED, VerificationStatus.REJECTED],
  [VerificationStatus.VERIFIED]: [VerificationStatus.EXPIRED, VerificationStatus.SUSPENDED],
  [VerificationStatus.REJECTED]: [VerificationStatus.PENDING],
  [VerificationStatus.EXPIRED]: [VerificationStatus.PENDING],
  [VerificationStatus.SUSPENDED]: [VerificationStatus.PENDING, VerificationStatus.VERIFIED],
};

@Injectable()
export class CareerVerificationService {
  constructor(
    @InjectModel(CareerVerification.name) private readonly model: Model<CareerVerificationDocument>,
    @InjectModel(OrganizationMember.name) private readonly memberModel: Model<OrganizationMemberDocument>,
    private readonly audit: AuditService,
  ) {}

  async submit(dto: SubmitVerificationDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    await this.assertCanSubmit(dto, actor);
    if (dto.subjectType === VerificationSubjectType.CANDIDATE && !dto.consentRecorded) {
      throw new BadRequestException('consentRecorded is required for candidate identity verification');
    }
    const tenantId = dto.subjectType === VerificationSubjectType.EMPLOYER ? (dto.tenantId ?? dto.subjectId) : null;
    const existing = await this.model.findOne({ subjectType: dto.subjectType, subjectId: dto.subjectId, tenantId }).exec();
    if (existing && existing.status === VerificationStatus.PENDING) {
      throw new ConflictException('A verification request is already pending for this subject');
    }
    const now = new Date();
    const payload = {
      subjectType: dto.subjectType,
      subjectId: dto.subjectId,
      tenantId,
      status: VerificationStatus.PENDING,
      providerRef: dto.providerRef,
      policyCode: dto.policyCode,
      reason: null,
      submittedAt: now,
      reviewedAt: null,
      reviewedBy: null,
      expiresAt: null,
      consentRecorded: !!dto.consentRecorded,
      consentAt: dto.consentRecorded ? now : null,
      evidenceRefs: dto.evidenceRefs ?? [],
    };
    let doc;
    if (!existing) {
      doc = await new this.model({ ...payload, version: 1 }).save();
    } else {
      doc = await this.model.findOneAndUpdate(
        { _id: existing._id, version: existing.version },
        { $set: { ...payload, version: existing.version + 1 } },
        { new: true },
      ).exec();
      if (!doc) throw new ConflictException('Verification record changed concurrently. Retry.');
    }
    await this.audit.record({
      action: dto.subjectType === VerificationSubjectType.EMPLOYER ? AuditAction.CAREER_EMPLOYER_VERIFICATION_SUBMITTED : AuditAction.CAREER_CANDIDATE_VERIFICATION_SUBMITTED,
      context: ctx ?? systemAuditContext(),
      target: { type: 'career_verification', id: doc.id },
      before: existing ? { status: existing.status, version: existing.version } : null,
      after: { status: doc.status, version: doc.version, subjectType: doc.subjectType, subjectId: doc.subjectId },
    });
    return this.sanitize(doc, actor);
  }

  async review(id: string, dto: ReviewVerificationDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    if (actor.role !== Role.ADMIN) throw new ForbiddenException('Platform admin access required');
    const doc = await this.model.findById(id).exec();
    if (!doc) throw new NotFoundException('Verification record not found');
    const allowed = TRANSITIONS[doc.status] ?? [];
    if (!allowed.includes(dto.status)) throw new BadRequestException(`Invalid verification transition: ${doc.status} -> ${dto.status}`);
    const before = { status: doc.status, version: doc.version };
    const updated = await this.model.findOneAndUpdate(
      { _id: id, version: doc.version, status: doc.status },
      { $set: { status: dto.status, reason: dto.reason ?? null, reviewedAt: new Date(), reviewedBy: actor.userId, expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null, version: doc.version + 1 } },
      { new: true },
    ).exec();
    if (!updated) throw new ConflictException('Verification record changed concurrently. Retry.');
    await this.audit.record({
      action: updated.subjectType === VerificationSubjectType.EMPLOYER ? AuditAction.CAREER_EMPLOYER_VERIFICATION_REVIEWED : AuditAction.CAREER_CANDIDATE_VERIFICATION_REVIEWED,
      context: ctx ?? systemAuditContext(),
      target: { type: 'career_verification', id },
      before,
      after: { status: updated.status, version: updated.version },
      reason: dto.reason ?? null,
    });
    return updated;
  }

  async getMine(actor: { userId: string; role?: string }) {
    const docs = await this.model.find({ $or: [{ subjectType: VerificationSubjectType.CANDIDATE, subjectId: actor.userId }, { reviewedBy: actor.userId }] }).sort({ updatedAt: -1 }).exec();
    return docs.map((d) => this.sanitize(d, actor));
  }

  async getForSubject(subjectType: VerificationSubjectType, subjectId: string, actor: { userId: string; role?: string }) {
    await this.assertCanRead(subjectType, subjectId, actor);
    const doc = await this.model.findOne({ subjectType, subjectId, ...(subjectType === VerificationSubjectType.EMPLOYER ? { tenantId: subjectId } : { tenantId: null }) }).exec();
    if (!doc) throw new NotFoundException('Verification record not found');
    return this.sanitize(doc, actor);
  }

  private async assertCanSubmit(dto: SubmitVerificationDto, actor: { userId: string; role?: string }) {
    if (actor.role === Role.ADMIN) return;
    if (dto.subjectType === VerificationSubjectType.CANDIDATE) {
      if (dto.subjectId !== actor.userId) throw new ForbiddenException('You may only submit your own verification');
      return;
    }
    const orgId = dto.tenantId ?? dto.subjectId;
    const member = await this.memberModel.findOne({ organizationId: orgId, userId: actor.userId, deletedAt: null, role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] } }).exec();
    if (!member) throw new ForbiddenException('Organization owner/admin access required');
  }

  private async assertCanRead(subjectType: VerificationSubjectType, subjectId: string, actor: { userId: string; role?: string }) {
    if (actor.role === Role.ADMIN) return;
    if (subjectType === VerificationSubjectType.CANDIDATE) {
      if (subjectId !== actor.userId) throw new ForbiddenException('Access denied');
      return;
    }
    const member = await this.memberModel.findOne({ organizationId: subjectId, userId: actor.userId, deletedAt: null }).exec();
    if (!member) throw new ForbiddenException('Organization membership required');
  }

  private sanitize(doc: CareerVerificationDocument, actor: { userId: string; role?: string }) {
    const obj = doc.toObject() as any;
    if (actor.role !== Role.ADMIN) {
      delete obj.reviewedBy;
      // keep refs visible to owner/admin for traceability but never expose raw docs (none stored)
    }
    return obj;
  }
}
