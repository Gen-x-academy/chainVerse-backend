import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { OrganizationMember } from '../../organization-member/schemas/organization-member.schema';
import { OrganizationRole } from '../../common/enums/organization-role.enum';
import { Role } from '../../common/enums/role.enum';
import { snapshot } from '../../common/audit/audit-redaction';
import {
  CareerProfile,
  CareerProfileDocument,
  CareerProfileStatus,
  CareerProfileType,
} from '../schemas/career-profile.schema';
import {
  ChangeCareerProfileStatusDto,
  CreateCareerProfileDto,
  ListCareerProfilesQueryDto,
  UpdateCareerProfileDto,
} from '../dto/profile.dto';

const TARGET = 'career_profile';
const AUDIT_FIELDS = [
  'profileType',
  'userId',
  'organizationId',
  'status',
  'version',
  'headline',
  'opportunitySeekingStatus',
  'mentoringAvailable',
  'alumniDirectoryVisible',
  'employerMembershipVerified',
  'publicRecruiterProfile',
] as const;

const ALLOWED_TRANSITIONS: Record<CareerProfileStatus, CareerProfileStatus[]> = {
  [CareerProfileStatus.DRAFT]: [CareerProfileStatus.ACTIVE, CareerProfileStatus.ARCHIVED],
  [CareerProfileStatus.ACTIVE]: [CareerProfileStatus.SUSPENDED, CareerProfileStatus.ARCHIVED],
  [CareerProfileStatus.SUSPENDED]: [CareerProfileStatus.ACTIVE, CareerProfileStatus.ARCHIVED],
  [CareerProfileStatus.ARCHIVED]: [],
};

export interface Actor {
  userId: string;
  role?: string;
}

@Injectable()
export class CareerProfileService {
  constructor(
    @InjectModel(CareerProfile.name)
    private readonly profileModel: Model<CareerProfileDocument>,
    @InjectModel(OrganizationMember.name)
    private readonly memberModel: Model<OrganizationMemberDocument>,
    private readonly auditService: AuditService,
  ) {}

  async create(dto: CreateCareerProfileDto, actor: Actor, audit?: AuditContext): Promise<CareerProfile> {
    this.assertCreateAllowed(dto, actor);
    await this.assertOrgAccessIfNeeded(dto.profileType, dto.organizationId ?? null, actor);

    if (dto.profileType === CareerProfileType.RECRUITER && !dto.organizationId) {
      throw new BadRequestException('organizationId is required for recruiter profiles');
    }

    const existing = await this.profileModel.findOne({
      userId: actor.userId,
      profileType: dto.profileType,
      organizationId: dto.organizationId ?? null,
    });
    if (existing) {
      throw new ConflictException('A profile of this type already exists for this scope');
    }

    const now = new Date();
    const doc = await new this.profileModel({
      ...dto,
      userId: actor.userId,
      organizationId: dto.organizationId ?? null,
      status: CareerProfileStatus.DRAFT,
      version: 1,
      lastStatusReason: 'created',
      lastStatusChangedBy: actor.userId,
      lastStatusChangedAt: now,
    }).save();

    await this.auditService.record({
      action: AuditAction.CAREER_PROFILE_CREATED,
      context: audit ?? systemAuditContext(),
      target: { type: TARGET, id: doc.id },
      before: null,
      after: snapshot(doc, AUDIT_FIELDS),
    });
    return doc;
  }

  async findMine(actor: Actor, query: ListCareerProfilesQueryDto): Promise<CareerProfile[]> {
    const filter: Record<string, unknown> = { userId: actor.userId };
    if (query.profileType) filter.profileType = query.profileType;
    if (query.status) filter.status = query.status;
    if (query.organizationId) filter.organizationId = query.organizationId;
    return this.profileModel.find(filter).sort({ updatedAt: -1 }).exec();
  }

  async findOne(id: string, actor: Actor): Promise<CareerProfile> {
    const doc = await this.require(id);
    await this.assertCanRead(doc, actor);
    return this.redactForRead(doc, actor);
  }

  async update(id: string, dto: UpdateCareerProfileDto, actor: Actor, audit?: AuditContext): Promise<CareerProfile> {
    const doc = await this.require(id);
    this.assertCanMutate(doc, actor);
    if (dto.profileType && dto.profileType !== doc.profileType) {
      throw new BadRequestException('profileType cannot be changed');
    }
    if (dto.organizationId !== undefined && (dto.organizationId ?? null) !== (doc.organizationId ?? null)) {
      throw new BadRequestException('organizationId cannot be changed');
    }

    const before = snapshot(doc, AUDIT_FIELDS);
    const nextVersion = doc.version + 1;
    const updated = await this.profileModel
      .findOneAndUpdate(
        { _id: id, version: doc.version },
        { $set: { ...dto, version: nextVersion } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new ConflictException('Profile was modified by another request. Reload and retry.');
    }

    await this.auditService.record({
      action: AuditAction.CAREER_PROFILE_UPDATED,
      context: audit ?? systemAuditContext(),
      target: { type: TARGET, id },
      before,
      after: snapshot(updated, AUDIT_FIELDS),
    });
    return updated;
  }

  async changeStatus(
    id: string,
    dto: ChangeCareerProfileStatusDto,
    actor: Actor,
    audit?: AuditContext,
  ): Promise<CareerProfile> {
    const doc = await this.require(id);
    this.assertCanMutate(doc, actor);

    const allowed = ALLOWED_TRANSITIONS[doc.status] ?? [];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException(
        `Invalid career profile status transition: ${doc.status} -> ${dto.status}`,
      );
    }

    const before = snapshot(doc, AUDIT_FIELDS);
    const now = new Date();
    const updated = await this.profileModel
      .findOneAndUpdate(
        { _id: id, version: doc.version, status: doc.status },
        {
          $set: {
            status: dto.status,
            version: doc.version + 1,
            lastStatusReason: dto.reason,
            lastStatusChangedBy: actor.userId,
            lastStatusChangedAt: now,
            archivedAt: dto.status === CareerProfileStatus.ARCHIVED ? now : doc.archivedAt,
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new ConflictException('Profile status changed concurrently. Reload and retry.');
    }

    await this.auditService.record({
      action: AuditAction.CAREER_PROFILE_STATUS_CHANGED,
      context: audit ?? systemAuditContext(),
      target: { type: TARGET, id },
      before,
      after: snapshot(updated, AUDIT_FIELDS),
      reason: dto.reason,
    });
    return updated;
  }

  private async require(id: string): Promise<CareerProfileDocument> {
    const doc = await this.profileModel.findById(id).exec();
    if (!doc) throw new NotFoundException('Career profile not found');
    return doc;
  }

  private assertCreateAllowed(dto: CreateCareerProfileDto, actor: Actor): void {
    if (!actor?.userId) throw new ForbiddenException('Authentication required');
    if (dto.profileType === CareerProfileType.RECRUITER && actor.role === Role.STUDENT) {
      // Students cannot self-create recruiter profiles; recruiter role or org admin path is required.
      // Platform admins/moderators are allowed for support operations.
      // Actual org authority is checked below.
    }
  }

  private async assertOrgAccessIfNeeded(
    profileType: CareerProfileType,
    organizationId: string | null,
    actor: Actor,
  ): Promise<void> {
    if (profileType !== CareerProfileType.RECRUITER) return;
    if (!organizationId) throw new BadRequestException('organizationId is required for recruiter profiles');
    if (actor.role === Role.ADMIN) return;
    const membership = await this.memberModel.findOne({
      organizationId,
      userId: actor.userId,
      deletedAt: null,
      role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] },
    }).exec();
    if (!membership) {
      throw new ForbiddenException('Organization admin/owner membership required for recruiter profile');
    }
  }

  private async assertCanRead(doc: CareerProfileDocument, actor: Actor): Promise<void> {
    if (actor.role === Role.ADMIN) return;
    if (doc.userId === actor.userId) return;
    if (doc.profileType === CareerProfileType.RECRUITER && doc.publicRecruiterProfile && doc.status === CareerProfileStatus.ACTIVE) return;
    if (doc.profileType === CareerProfileType.ALUMNI && doc.alumniDirectoryVisible && doc.status === CareerProfileStatus.ACTIVE) return;
    if (doc.organizationId) {
      const membership = await this.memberModel.findOne({ organizationId: doc.organizationId, userId: actor.userId, deletedAt: null }).exec();
      if (membership) return;
    }
    throw new ForbiddenException('You do not have access to this career profile');
  }

  private assertCanMutate(doc: CareerProfileDocument, actor: Actor): void {
    if (actor.role === Role.ADMIN) return;
    if (doc.userId !== actor.userId) {
      throw new ForbiddenException('You may only modify your own career profile');
    }
  }

  private redactForRead(doc: CareerProfileDocument, actor: Actor): CareerProfile {
    const isOwner = doc.userId === actor.userId || actor.role === Role.ADMIN;
    if (isOwner) return doc;
    const obj = doc.toObject() as any;
    // Never expose private contact/governance fields to non-owners.
    delete obj.delegatedToUserIds;
    delete obj.lastStatusChangedBy;
    delete obj.lastStatusReason;
    const pc = obj.privacyControls ?? {};
    if (!pc.showLocation) obj.locationPolicy = undefined;
    if (!pc.showExperience) obj.experience = [];
    if (!pc.showEducation) obj.education = [];
    if (!pc.showSkills) obj.skills = [];
    if (!pc.showPortfolio) obj.portfolioLinks = [];
    if (!pc.showAvailability) obj.availability = undefined;
    // Email is not stored on this profile model; showEmail reserved for linked account projections.
    return obj;
  }
}
