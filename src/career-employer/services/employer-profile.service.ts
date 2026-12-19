import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { snapshot } from '../../common/audit/audit-redaction';
import { Role } from '../../common/enums/role.enum';
import { OrganizationRole } from '../../common/enums/organization-role.enum';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';
import { EmployerProfile, EmployerProfileDocument, EmployerProfileStatus } from '../schemas/employer-profile.schema';
import { ChangeEmployerStatusDto, CreateEmployerProfileDto, ListEmployerPublicQueryDto, UpdateEmployerProfileDto, UpsertEmployerBadgeDto } from '../dto/employer-profile.dto';

const TARGET = 'career_employer_profile';
const FIELDS = ['organizationId','name','status','version','industry','sizeBand','workModes','verificationBadges','suspendedUntil'] as const;
const TRANSITIONS: Record<EmployerProfileStatus, EmployerProfileStatus[]> = {
  [EmployerProfileStatus.DRAFT]: [EmployerProfileStatus.ACTIVE, EmployerProfileStatus.ARCHIVED],
  [EmployerProfileStatus.ACTIVE]: [EmployerProfileStatus.SUSPENDED, EmployerProfileStatus.BLOCKED, EmployerProfileStatus.ARCHIVED],
  [EmployerProfileStatus.SUSPENDED]: [EmployerProfileStatus.ACTIVE, EmployerProfileStatus.BLOCKED, EmployerProfileStatus.ARCHIVED],
  [EmployerProfileStatus.BLOCKED]: [EmployerProfileStatus.ACTIVE, EmployerProfileStatus.ARCHIVED],
  [EmployerProfileStatus.ARCHIVED]: [],
};

@Injectable()
export class EmployerProfileService {
  constructor(
    @InjectModel(EmployerProfile.name) private readonly model: Model<EmployerProfileDocument>,
    @InjectModel(OrganizationMember.name) private readonly memberModel: Model<OrganizationMemberDocument>,
    private readonly audit: AuditService,
  ) {}

  async create(dto: CreateEmployerProfileDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    await this.assertOrgAdmin(dto.organizationId, actor);
    const existing = await this.model.findOne({ organizationId: dto.organizationId }).exec();
    if (existing) throw new ConflictException('Employer profile already exists for this organization');
    const doc = await new this.model({ ...dto, status: EmployerProfileStatus.DRAFT, version: 1, lastStatusReason: 'created', lastStatusChangedBy: actor.userId, lastStatusChangedAt: new Date() }).save();
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_PROFILE_CREATED, context: ctx ?? systemAuditContext(), target: { type: TARGET, id: doc.id }, before: null, after: snapshot(doc, FIELDS) });
    return doc;
  }

  async update(id: string, dto: UpdateEmployerProfileDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    const doc = await this.require(id);
    await this.assertOrgAdmin(doc.organizationId, actor);
    if (dto.organizationId && dto.organizationId !== doc.organizationId) throw new BadRequestException('organizationId cannot be changed');
    this.assertMutable(doc.status);
    const before = snapshot(doc, FIELDS);
    const updated = await this.model.findOneAndUpdate({ _id: id, version: doc.version }, { $set: { ...dto, organizationId: doc.organizationId, version: doc.version + 1 } }, { new: true }).exec();
    if (!updated) throw new ConflictException('Employer profile was modified concurrently. Reload and retry.');
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_PROFILE_UPDATED, context: ctx ?? systemAuditContext(), target: { type: TARGET, id }, before, after: snapshot(updated, FIELDS) });
    return updated;
  }

  async getPublic(id: string) {
    const doc = await this.require(id);
    if (doc.status !== EmployerProfileStatus.ACTIVE) throw new NotFoundException('Employer profile not found');
    return this.sanitizePublic(doc);
  }

  async listPublic(query: ListEmployerPublicQueryDto) {
    const filter: any = { status: EmployerProfileStatus.ACTIVE };
    if (query.industry) filter.industry = query.industry;
    if (query.workMode) filter.workModes = query.workMode;
    const docs = await this.model.find(filter).sort({ updatedAt: -1 }).limit(100).exec();
    return docs.map((d) => this.sanitizePublic(d));
  }

  async upsertBadge(id: string, dto: UpsertEmployerBadgeDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    const doc = await this.require(id);
    this.assertPlatformAdmin(actor);
    const before = snapshot(doc, FIELDS);
    const badges = [...(doc.verificationBadges ?? [])];
    const idx = badges.findIndex((b: any) => b.type === dto.type);
    const next = { ...dto, verifiedAt: dto.status === 'verified' ? new Date() : null, expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null };
    if (idx >= 0) badges[idx] = next as any; else badges.push(next as any);
    const updated = await this.model.findOneAndUpdate({ _id: id, version: doc.version }, { $set: { verificationBadges: badges, version: doc.version + 1 } }, { new: true }).exec();
    if (!updated) throw new ConflictException('Employer profile was modified concurrently. Reload and retry.');
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_BADGE_UPDATED, context: ctx ?? systemAuditContext(), target: { type: TARGET, id }, before, after: snapshot(updated, FIELDS), reason: `${dto.type}:${dto.status}` });
    return updated;
  }

  async changeStatus(id: string, dto: ChangeEmployerStatusDto, actor: { userId: string; role?: string }, ctx?: AuditContext) {
    const doc = await this.require(id);
    // suspension/blocking is platform-admin action; org admins may activate/archive own draft/active profile? keep strict: admin only for suspend/block, org admin for activate/archive.
    const isPrivileged = actor.role === Role.ADMIN;
    if ((dto.status === EmployerProfileStatus.SUSPENDED || dto.status === EmployerProfileStatus.BLOCKED) && !isPrivileged) {
      throw new ForbiddenException('Only platform admin can suspend or block an employer profile');
    }
    if (!isPrivileged) await this.assertOrgAdmin(doc.organizationId, actor);
    const allowed = TRANSITIONS[doc.status] ?? [];
    if (!allowed.includes(dto.status)) throw new BadRequestException(`Invalid employer profile transition: ${doc.status} -> ${dto.status}`);
    const before = snapshot(doc, FIELDS);
    const now = new Date();
    const updated = await this.model.findOneAndUpdate(
      { _id: id, version: doc.version, status: doc.status },
      { $set: { status: dto.status, version: doc.version + 1, lastStatusReason: dto.reason, lastStatusChangedBy: actor.userId, lastStatusChangedAt: now, suspensionReason: (dto.status === EmployerProfileStatus.SUSPENDED || dto.status === EmployerProfileStatus.BLOCKED) ? dto.reason : null, suspendedAt: (dto.status === EmployerProfileStatus.SUSPENDED || dto.status === EmployerProfileStatus.BLOCKED) ? now : null, suspendedUntil: dto.suspendedUntil ? new Date(dto.suspendedUntil) : null } },
      { new: true },
    ).exec();
    if (!updated) throw new ConflictException('Employer profile state changed concurrently. Reload and retry.');
    const action = dto.status === EmployerProfileStatus.SUSPENDED || dto.status === EmployerProfileStatus.BLOCKED ? AuditAction.CAREER_EMPLOYER_SUSPENSION_APPLIED : (doc.status === EmployerProfileStatus.SUSPENDED || doc.status === EmployerProfileStatus.BLOCKED ? AuditAction.CAREER_EMPLOYER_SUSPENSION_LIFTED : AuditAction.CAREER_EMPLOYER_PROFILE_STATUS_CHANGED);
    await this.audit.record({ action, context: ctx ?? systemAuditContext(), target: { type: TARGET, id }, before, after: snapshot(updated, FIELDS), reason: dto.reason });
    return updated;
  }

  async getForOrgAdmin(id: string, actor: { userId: string; role?: string }) {
    const doc = await this.require(id);
    await this.assertOrgAdmin(doc.organizationId, actor);
    return doc;
  }

  private async require(id: string) {
    const doc = await this.model.findById(id).exec();
    if (!doc) throw new NotFoundException('Employer profile not found');
    return doc;
  }

  private async assertOrgAdmin(organizationId: string, actor: { userId: string; role?: string }) {
    if (actor.role === Role.ADMIN) return;
    const membership = await this.memberModel.findOne({ organizationId, userId: actor.userId, deletedAt: null, role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] } }).exec();
    if (!membership) throw new ForbiddenException('Organization owner/admin access required');
  }
  private assertPlatformAdmin(actor: { role?: string }) {
    if (actor.role !== Role.ADMIN) throw new ForbiddenException('Platform admin access required');
  }
  private assertMutable(status: EmployerProfileStatus) {
    if (status === EmployerProfileStatus.SUSPENDED || status === EmployerProfileStatus.BLOCKED) {
      throw new ForbiddenException('Suspended or blocked employer profiles cannot be modified');
    }
  }
  private sanitizePublic(doc: EmployerProfileDocument) {
    const obj = doc.toObject() as any;
    delete obj.suspensionReason;
    delete obj.lastStatusChangedBy;
    delete obj.lastStatusReason;
    // expose only safe badge fields
    obj.verificationBadges = (obj.verificationBadges ?? []).map((b: any) => ({ type: b.type, status: b.status, issuer: b.issuer ?? null, verifiedAt: b.verifiedAt ?? null, expiresAt: b.expiresAt ?? null, note: b.note ?? null }));
    return obj;
  }
}
