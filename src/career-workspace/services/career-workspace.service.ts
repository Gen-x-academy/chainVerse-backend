import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { Role } from '../../common/enums/role.enum';
import { OrganizationRole } from '../../common/enums/organization-role.enum';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';
import { CareerRoleContext, CareerRoleType, CareerTeamInvite, CareerWorkspace, InviteStatus, WorkspaceOnboardingStatus, CareerProfileExport } from '../schemas/career-workspace.schema';
import { AcceptInviteDto, CreateInviteDto, CreateWorkspaceDto, ExportProfileDto, SwitchRoleDto, UpdateOnboardingStepDto } from '../dto/career-workspace.dto';

const DEFAULT_STEPS = ['organization_setup','verification','policy_acceptance','team_invites','first_opportunity'];

@Injectable()
export class CareerWorkspaceService {
  constructor(
    @InjectModel(CareerWorkspace.name) private readonly workspaceModel: Model<CareerWorkspace>,
    @InjectModel(CareerRoleContext.name) private readonly roleModel: Model<CareerRoleContext>,
    @InjectModel(CareerTeamInvite.name) private readonly inviteModel: Model<CareerTeamInvite>,
    @InjectModel(CareerProfileExport.name) private readonly exportModel: Model<CareerProfileExport>,
    @InjectModel(OrganizationMember.name) private readonly memberModel: Model<OrganizationMember>,
    @InjectModel('CareerProfileRecord') private readonly profileModel: Model<any>,
    private readonly audit: AuditService,
  ) {}

  async createWorkspace(dto: CreateWorkspaceDto, actor: {userId:string; role?:string}, ctx?: AuditContext) {
    await this.assertOrgAdmin(dto.organizationId, actor);
    const existing = await this.workspaceModel.findOne({ organizationId: dto.organizationId }).exec();
    if (existing) throw new ConflictException('Workspace already exists for organization');
    const doc = await new this.workspaceModel({ organizationId: dto.organizationId, name: dto.name.trim(), onboardingStatus: WorkspaceOnboardingStatus.IN_PROGRESS, onboardingSteps: DEFAULT_STEPS.map((key)=>({key, done:false, doneAt:null})), version:1, createdBy: actor.userId }).save();
    await this.audit.record({ action: AuditAction.CAREER_WORKSPACE_ONBOARDING_UPDATED, context: ctx ?? systemAuditContext(), target: { type:'career_workspace', id: doc.id }, before:null, after:{ organizationId:doc.organizationId, status:doc.onboardingStatus } });
    return doc;
  }

  async getWorkspace(organizationId: string, actor: {userId:string; role?:string}) {
    await this.assertOrgMember(organizationId, actor);
    const doc = await this.workspaceModel.findOne({ organizationId }).exec();
    if (!doc) throw new NotFoundException('Career workspace not found');
    return doc;
  }

  async updateOnboarding(organizationId: string, dto: UpdateOnboardingStepDto, actor: {userId:string; role?:string}, ctx?: AuditContext) {
    await this.assertOrgAdmin(organizationId, actor);
    const doc = await this.workspaceModel.findOne({ organizationId }).exec();
    if (!doc) throw new NotFoundException('Career workspace not found');
    const steps = (doc.onboardingSteps ?? []).map((s: any) => s.key === dto.stepKey ? { ...s, done: !!dto.done, doneAt: dto.done ? new Date() : null } : s);
    if (!steps.find((s:any)=>s.key===dto.stepKey)) throw new BadRequestException('Unknown onboarding step');
    const allDone = steps.every((s:any)=>s.done);
    const status = allDone ? WorkspaceOnboardingStatus.COMPLETED : WorkspaceOnboardingStatus.IN_PROGRESS;
    const updated = await this.workspaceModel.findOneAndUpdate({ _id: doc._id, version: doc.version }, { $set: { onboardingSteps: steps, onboardingStatus: status, version: doc.version + 1 } }, { new:true }).exec();
    if (!updated) throw new ConflictException('Workspace changed concurrently. Retry.');
    await this.audit.record({ action: AuditAction.CAREER_WORKSPACE_ONBOARDING_UPDATED, context: ctx ?? systemAuditContext(), target: { type:'career_workspace', id: updated.id }, before:{ version: doc.version }, after:{ version: updated.version, status }, reason: dto.stepKey });
    return updated;
  }

  async inviteTeamMember(organizationId: string, dto: CreateInviteDto, actor: {userId:string; role?:string}, ctx?: AuditContext) {
    await this.assertOrgAdmin(organizationId, actor);
    if (![CareerRoleType.RECRUITER, CareerRoleType.INTERVIEWER, CareerRoleType.COACH].includes(dto.role)) throw new BadRequestException('Role not inviteable in employer workspace');
    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 7*24*3600*1000);
    const existingPending = await this.inviteModel.findOne({ organizationId, email: dto.email.toLowerCase(), status: InviteStatus.PENDING }).exec();
    if (existingPending) throw new ConflictException('Pending invite already exists for this email');
    const doc = await new this.inviteModel({ organizationId, email: dto.email.toLowerCase(), role: dto.role, status: InviteStatus.PENDING, invitedBy: actor.userId, token, expiresAt, version:1 }).save();
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_TEAM_INVITED, context: ctx ?? systemAuditContext(), target: { type:'career_team_invite', id: doc.id }, before:null, after:{ organizationId, email: doc.email, role: doc.role, status: doc.status } });
    return { id: doc.id, organizationId, email: doc.email, role: doc.role, status: doc.status, expiresAt, inviteToken: token };
  }

  async acceptInvite(dto: AcceptInviteDto, actor: {userId:string; role?:string; email?:string}, ctx?: AuditContext) {
    const invite = await this.inviteModel.findOne({ token: dto.token }).exec();
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.status !== InviteStatus.PENDING) throw new BadRequestException(`Invite is ${invite.status}`);
    if (invite.expiresAt.getTime() < Date.now()) { invite.status = InviteStatus.EXPIRED; await invite.save(); throw new BadRequestException('Invite expired'); }
    // Bind acceptance to authenticated actor; email binding is best-effort when available.
    if (actor.email && actor.email.toLowerCase() !== invite.email) throw new ForbiddenException('Invite email does not match authenticated user');
    const updated = await this.inviteModel.findOneAndUpdate({ _id: invite._id, version: invite.version, status: InviteStatus.PENDING }, { $set: { status: InviteStatus.ACCEPTED, acceptedBy: actor.userId, version: invite.version + 1 } }, { new:true }).exec();
    if (!updated) throw new ConflictException('Invite changed concurrently. Retry.');
    // Upsert org membership role mapping for recruiter/interviewer/coach.
    const roleMap: any = { [CareerRoleType.RECRUITER]: OrganizationRole.ADMIN, [CareerRoleType.INTERVIEWER]: OrganizationRole.MEMBER, [CareerRoleType.COACH]: OrganizationRole.MEMBER };
    await this.memberModel.updateOne({ organizationId: invite.organizationId, userId: actor.userId, deletedAt: null }, { $setOnInsert: { organizationId: invite.organizationId, userId: actor.userId, role: roleMap[invite.role] ?? OrganizationRole.MEMBER } }, { upsert: true }).exec();
    await this.upsertRoleContext(actor.userId, { role: invite.role, organizationId: invite.organizationId }, ctx);
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_TEAM_ACCEPTED, context: ctx ?? systemAuditContext(), target: { type:'career_team_invite', id: invite.id }, before:{ status: InviteStatus.PENDING }, after:{ status: InviteStatus.ACCEPTED, acceptedBy: actor.userId } });
    return { id: invite.id, organizationId: invite.organizationId, role: invite.role, status: InviteStatus.ACCEPTED };
  }

  async revokeInvite(organizationId: string, inviteId: string, actor: {userId:string; role?:string}, ctx?: AuditContext) {
    await this.assertOrgAdmin(organizationId, actor);
    const invite = await this.inviteModel.findOne({ _id: inviteId, organizationId }).exec();
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.status !== InviteStatus.PENDING) throw new BadRequestException(`Invite is ${invite.status}`);
    const updated = await this.inviteModel.findOneAndUpdate({ _id: inviteId, version: invite.version, status: InviteStatus.PENDING }, { $set: { status: InviteStatus.REVOKED, version: invite.version + 1, reason: 'revoked_by_admin' } }, { new:true }).exec();
    if (!updated) throw new ConflictException('Invite changed concurrently. Retry.');
    await this.audit.record({ action: AuditAction.CAREER_EMPLOYER_TEAM_REVOKED, context: ctx ?? systemAuditContext(), target: { type:'career_team_invite', id: inviteId }, before:{ status: InviteStatus.PENDING }, after:{ status: InviteStatus.REVOKED }, reason:'revoked_by_admin' });
    return updated;
  }

  async listInvites(organizationId: string, actor: {userId:string; role?:string}) {
    await this.assertOrgAdmin(organizationId, actor);
    return this.inviteModel.find({ organizationId }).sort({ createdAt: -1 }).limit(100).exec();
  }

  async switchRole(actor: {userId:string; role?:string}, dto: SwitchRoleDto, ctx?: AuditContext) {
    return this.upsertRoleContext(actor.userId, dto, ctx, actor);
  }

  async getRoleContext(userId: string) {
    const doc = await this.roleModel.findOne({ userId }).exec();
    if (doc) return doc;
    return new this.roleModel({ userId, availableRoles:[CareerRoleType.CANDIDATE], activeRole: CareerRoleType.CANDIDATE, organizationId:null, version:1 }).save();
  }

  async exportProfile(userId: string, dto: ExportProfileDto, ctx?: AuditContext) {
    const sections = dto.sections?.length ? dto.sections : ['candidate','alumni','recruiter'];
    // Read from career_profiles collection when present (module may be deployed independently).
    let profiles: any[] = [];
    try {
      profiles = await this.profileModel.find({ userId, profileType: { $in: sections } }).lean().exec();
    } catch {
      profiles = [];
    }
    const payload = {
      schema: 'chainverse.career-profile-export.v1',
      exportedAt: new Date().toISOString(),
      userId,
      sections,
      profiles: profiles.map((p:any) => ({
        profileType: p.profileType,
        organizationId: p.organizationId ?? null,
        status: p.status,
        headline: p.headline ?? null,
        bio: p.bio ?? null,
        goals: p.goals ?? [],
        skills: p.skills ?? [],
        experience: p.experience ?? [],
        education: p.education ?? [],
        languages: p.languages ?? [],
        portfolioLinks: p.portfolioLinks ?? [],
        availability: p.availability ?? null,
        opportunitySeekingStatus: p.opportunitySeekingStatus ?? null,
        verifiedAchievements: p.verifiedAchievements ?? [],
        mentoringAvailable: !!p.mentoringAvailable,
        employerAffiliation: p.employerAffiliation ?? null,
        recruiterRoleTitle: p.recruiterRoleTitle ?? null,
        hiringScopes: p.hiringScopes ?? [],
        publicRecruiterProfile: !!p.publicRecruiterProfile,
        updatedAt: p.updatedAt ?? null,
      })),
      integrity: { algorithm: 'sha256', canonicalization: 'json-stringify-v1' },
    };
    const checksum = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const doc = await new this.exportModel({ userId, format:'json', sections, status:'ready', payload, checksum, version:1 }).save();
    await this.audit.record({ action: AuditAction.CAREER_PROFILE_EXPORTED, context: ctx ?? systemAuditContext(), target: { type:'career_profile_export', id: doc.id }, before:null, after:{ userId, sectionsCount: sections.length, checksum } });
    return { id: doc.id, format: doc.format, checksum, createdAt: (doc as any).createdAt, payload };
  }

  private async upsertRoleContext(userId: string, dto: SwitchRoleDto, ctx?: AuditContext, actor?: {userId:string; role?:string}) {
    if ([CareerRoleType.RECRUITER, CareerRoleType.INTERVIEWER].includes(dto.role)) {
      if (!dto.organizationId) throw new BadRequestException('organizationId required for recruiter/interviewer context');
      await this.assertOrgMember(dto.organizationId, { userId, role: actor?.role ?? Role.STUDENT });
    }
    const existing = await this.roleModel.findOne({ userId }).exec();
    const available = new Set<CareerRoleType>(existing?.availableRoles ?? [CareerRoleType.CANDIDATE]);
    available.add(dto.role);
    if (!existing) {
      const created = await new this.roleModel({ userId, availableRoles: Array.from(available), activeRole: dto.role, organizationId: dto.organizationId ?? null, version:1 }).save();
      await this.audit.record({ action: AuditAction.CAREER_ROLE_SWITCHED, context: ctx ?? systemAuditContext(), target: { type:'career_role_context', id: created.id }, before:null, after:{ activeRole: created.activeRole, organizationId: created.organizationId } });
      return created;
    }
    const updated = await this.roleModel.findOneAndUpdate({ _id: existing._id, version: existing.version }, { $set: { availableRoles: Array.from(available), activeRole: dto.role, organizationId: dto.organizationId ?? null, version: existing.version + 1 } }, { new:true }).exec();
    if (!updated) throw new ConflictException('Role context changed concurrently. Retry.');
    await this.audit.record({ action: AuditAction.CAREER_ROLE_SWITCHED, context: ctx ?? systemAuditContext(), target: { type:'career_role_context', id: updated.id }, before:{ activeRole: existing.activeRole, version: existing.version }, after:{ activeRole: updated.activeRole, version: updated.version } });
    return updated;
  }

  private async assertOrgAdmin(organizationId: string, actor: {userId:string; role?:string}) {
    if (actor.role === Role.ADMIN) return;
    const m = await this.memberModel.findOne({ organizationId, userId: actor.userId, deletedAt: null, role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] } }).exec();
    if (!m) throw new ForbiddenException('Organization owner/admin access required');
  }
  private async assertOrgMember(organizationId: string, actor: {userId:string; role?:string}) {
    if (actor.role === Role.ADMIN) return;
    const m = await this.memberModel.findOne({ organizationId, userId: actor.userId, deletedAt: null }).exec();
    if (!m) throw new ForbiddenException('Organization membership required');
  }
}
