import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { Role } from '../../common/enums/role.enum';
import { OrganizationRole } from '../../common/enums/organization-role.enum';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';
import { EmployerPolicy, EmployerPolicyDocument } from '../schemas/employer-policy.schema';
import { UpsertEmployerPolicyDto } from '../dto/employer-profile.dto';

@Injectable()
export class EmployerPolicyService {
  constructor(
    @InjectModel(EmployerPolicy.name) private readonly model: Model<EmployerPolicyDocument>,
    @InjectModel(OrganizationMember.name) private readonly memberModel: Model<OrganizationMemberDocument>,
    private readonly audit: AuditService,
  ) {}

  async upsert(organizationId: string, dto: UpsertEmployerPolicyDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    await this.assertOrgAdmin(organizationId, actor);
    const latest = await this.model.findOne({ organizationId }).sort({ version: -1 }).exec();
    const version = (latest?.version ?? 0) + 1;
    if (latest?.isCurrent) {
      await this.model.updateOne({ _id: latest._id }, { $set: { isCurrent: false } }).exec();
    }
    const doc = await new this.model({
      organizationId,
      version,
      isCurrent: true,
      sections: dto.sections,
      changeSummary: dto.changeSummary,
      createdBy: actor.userId,
      effectiveAt: dto.effectiveAt ? new Date(dto.effectiveAt) : new Date(),
    }).save();
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_POLICY_UPSERTED, context: ctx ?? systemAuditContext(), target: { type: 'career_employer_policy', id: doc.id }, before: latest ? { version: latest.version } : null, after: { version: doc.version, organizationId }, reason: dto.changeSummary ?? null });
    return doc;
  }

  async getCurrent(organizationId: string) {
    const doc = await this.model.findOne({ organizationId, isCurrent: true }).exec();
    if (!doc) throw new NotFoundException('Employer policy not found');
    return doc;
  }

  async listVersions(organizationId: string, actor: { userId: string; role?: string }) {
    await this.assertOrgAdmin(organizationId, actor);
    return this.model.find({ organizationId }).sort({ version: -1 }).limit(50).exec();
  }

  private async assertOrgAdmin(organizationId: string, actor: { userId: string; role?: string }) {
    if (actor.role === Role.ADMIN) return;
    const membership = await this.memberModel.findOne({ organizationId, userId: actor.userId, deletedAt: null, role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] } }).exec();
    if (!membership) throw new ForbiddenException('Organization owner/admin access required');
  }
}
