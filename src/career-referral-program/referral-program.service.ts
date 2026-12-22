import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  authorizeCareerAction,
  mapPlatformRoleToCareerRole,
} from '../career/access/career-access';
import {
  EmployerProfile,
  EmployerProfileStatus,
  VerificationBadgeStatus,
  VerificationBadgeType,
  type EmployerProfileDocument,
} from '../career-employer/schemas/employer-profile.schema';
import {
  ReferralRewardProgramme,
  type ReferralRewardProgrammeDocument,
} from '../career-referral/schemas/referral-reward-programme.schema';
import { AuditAction } from '../common/audit/audit-action.enum';
import type { AuditContext } from '../common/audit/audit-context';
import { AuditService } from '../common/audit/audit.service';
import { OrganizationRole } from '../common/enums/organization-role.enum';
import {
  OrganizationMember,
  type OrganizationMemberDocument,
} from '../organization-member/schemas/organization-member.schema';
import {
  MAX_PROGRAM_VERSIONS,
  PROGRAM_TRANSITIONS,
  ProgramStatus,
  RewardMilestone,
} from './referral-program.domain';
import type {
  ChangeProgramStatusDto,
  CreateProgramDto,
  ModerateProgramDto,
  PageQueryDto,
  ProgramAdminDto,
  ProgramPageDto,
  ProgramTermsDto,
  PublishedProgramDto,
  UpdateProgramDto,
} from './referral-program.dto';
import {
  accessDenied,
  employerNotVerified,
  idempotencyConflict,
  invalidState,
  isDuplicateKey,
  programNotFound,
  rewardNotFunded,
  staleRevision,
  termsInvalid,
} from './referral-program.errors';
import {
  ReferralProgram,
  type ProgramTerms,
  type ProgramVersion,
  type ReferralProgramDocument,
} from './referral-program.schema';
import { ReferralInviteService } from './referral-invite.service';

const TARGET = 'employer_referral_program';

@Injectable()
export class ReferralProgramService {
  constructor(
    @InjectModel(ReferralProgram.name)
    private readonly programs: Model<ReferralProgramDocument>,
    @InjectModel(EmployerProfile.name)
    private readonly employers: Model<EmployerProfileDocument>,
    @InjectModel(OrganizationMember.name)
    private readonly members: Model<OrganizationMemberDocument>,
    @InjectModel(ReferralRewardProgramme.name)
    private readonly rewardProgrammes: Model<ReferralRewardProgrammeDocument>,
    private readonly invites: ReferralInviteService,
    private readonly audit: AuditService,
  ) {}

  // ── Employer administration ───────────────────────────────────────────────

  async create(
    organizationId: string,
    dto: CreateProgramDto,
    actor: AuditContext,
  ): Promise<ProgramAdminDto> {
    await this.assertOrgAdmin(organizationId, actor);
    await this.requireVerifiedEmployer(organizationId);
    const { idempotencyKey, ...input } = dto;
    const draft = toTerms(input);
    const createFingerprint = this.invites.digest(draft);
    try {
      const program = await this.programs.create({
        organizationId,
        idempotencyKey,
        createFingerprint,
        draft,
        createdBy: actor.actorId,
      });
      await this.record(program, null, actor);
      return toAdminView(program);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const existing = await this.programs
        .findOne({ organizationId, idempotencyKey })
        .select('+createFingerprint')
        .exec();
      if (existing?.createFingerprint !== createFingerprint) {
        throw idempotencyConflict();
      }
      return toAdminView(existing);
    }
  }

  /** Edits the draft only; versions already published never change. */
  async update(
    organizationId: string,
    programId: string,
    dto: UpdateProgramDto,
    actor: AuditContext,
  ): Promise<ProgramAdminDto> {
    const program = await this.requireOwned(organizationId, programId, actor);
    if (program.status === ProgramStatus.CLOSED) {
      throw invalidState('A closed program cannot be edited');
    }
    const { expectedRevision, ...input } = dto;
    return toAdminView(
      await this.write(program, expectedRevision, actor, {
        $set: { draft: toTerms(input) },
      }),
    );
  }

  /** Append the draft as the next immutable version. Safe to retry. */
  async publish(
    organizationId: string,
    programId: string,
    expectedRevision: number,
    actor: AuditContext,
  ): Promise<ProgramAdminDto> {
    const program = await this.requireOwned(organizationId, programId, actor);
    if (program.versions.some((v) => v.fromRevision === expectedRevision)) {
      return toAdminView(program);
    }
    if (
      program.status === ProgramStatus.CLOSED ||
      program.status === ProgramStatus.SUSPENDED
    ) {
      throw invalidState(`A ${program.status} program cannot be published`);
    }
    if (program.revision !== expectedRevision) throw staleRevision();
    if (program.versions.length >= MAX_PROGRAM_VERSIONS) {
      throw invalidState('Version limit reached; create a new program');
    }

    const employer = await this.requireVerifiedEmployer(organizationId);
    const terms = toTerms(program.draft);
    const inactive = terms.eligibleRoles.filter(
      (role) => !employer.activeOpportunityIds.includes(role.opportunityId),
    );
    if (inactive.length) {
      throw termsInvalid(
        "Every eligible role must be one of the employer's active opportunities",
      );
    }
    for (const role of terms.eligibleRoles)
      this.assertRoleVersion(program, role);
    const rewardProgrammeVersion = await this.matchReward(employer, terms);

    const version = program.versions.length + 1;
    const entry: ProgramVersion = {
      version,
      digest: this.invites.digest({
        domain: 'chainverse:employer-referral:program:v1',
        organizationId,
        programId,
        version,
        rewardProgrammeVersion,
        terms,
      }),
      terms,
      rewardProgrammeVersion,
      fromRevision: expectedRevision,
      publishedAt: new Date(),
      publishedBy: actor.actorId,
    };
    return toAdminView(
      await this.write(program, expectedRevision, actor, {
        // A paused program stays paused until it is resumed.
        ...(program.status === ProgramStatus.DRAFT
          ? { $set: { status: ProgramStatus.PUBLISHED } }
          : {}),
        $push: { versions: entry },
      }),
    );
  }

  async changeStatus(
    organizationId: string,
    programId: string,
    dto: ChangeProgramStatusDto,
    actor: AuditContext,
  ): Promise<ProgramAdminDto> {
    const program = await this.requireOwned(organizationId, programId, actor);
    const to = {
      pause: ProgramStatus.PAUSED,
      resume: ProgramStatus.PUBLISHED,
      close: ProgramStatus.CLOSED,
    }[dto.action];
    if (program.status === to) return toAdminView(program);
    // Draft goes live by publishing; suspension is lifted by a moderator.
    if (
      program.status === ProgramStatus.SUSPENDED ||
      (program.status === ProgramStatus.DRAFT && dto.action !== 'close') ||
      !PROGRAM_TRANSITIONS[program.status].includes(to)
    ) {
      throw invalidState(
        `Cannot ${dto.action} a program that is ${program.status}`,
      );
    }
    if (dto.action === 'resume') {
      await this.requireVerifiedEmployer(organizationId);
    }
    return toAdminView(
      await this.write(program, dto.expectedRevision, actor, {
        $set: { status: to },
      }),
    );
  }

  async getForAdmin(
    organizationId: string,
    programId: string,
    actor: AuditContext,
  ): Promise<ProgramAdminDto> {
    return toAdminView(
      await this.requireOwned(organizationId, programId, actor),
    );
  }

  // ── Moderation ────────────────────────────────────────────────────────────

  async moderate(
    programId: string,
    dto: ModerateProgramDto,
    actor: AuditContext,
  ): Promise<PublishedProgramDto> {
    assertModerator(actor);
    const to =
      dto.action === 'suspend' ? ProgramStatus.SUSPENDED : ProgramStatus.PAUSED;
    const program = await this.programs.findById(programId).exec();
    if (!program?.versions.length) throw programNotFound();
    if (await this.membership(program.organizationId, actor.actorId)) {
      throw accessDenied(); // no moderating your own employer
    }
    if (program.status === to) return toPublishedView(program);
    if (
      (dto.action === 'reinstate' &&
        program.status !== ProgramStatus.SUSPENDED) ||
      !PROGRAM_TRANSITIONS[program.status].includes(to)
    ) {
      throw invalidState(
        `Cannot ${dto.action} a program that is ${program.status}`,
      );
    }
    return toPublishedView(
      await this.write(program, program.revision, actor, {
        $set: { status: to },
      }),
    );
  }

  // ── Published reads ───────────────────────────────────────────────────────

  async listPublished(query: PageQueryDto): Promise<ProgramPageDto> {
    const limit = query.limit ?? 50;
    const docs = await this.programs
      .find({
        status: ProgramStatus.PUBLISHED,
        ...(query.cursor ? { _id: { $lt: query.cursor } } : {}),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .exec();
    return {
      items: docs.slice(0, limit).map((doc) => toPublishedView(doc)),
      nextCursor: docs.length > limit ? docs[limit - 1].id : null,
    };
  }

  async getPublished(programId: string): Promise<PublishedProgramDto> {
    return toPublishedView(await this.requirePublished(programId));
  }

  // ── Shared with the referral service ──────────────────────────────────────

  async requirePublished(programId: string): Promise<ReferralProgramDocument> {
    const program = await this.programs
      .findOne({ _id: programId, status: ProgramStatus.PUBLISHED })
      .exec();
    if (!program) throw programNotFound();
    return program;
  }

  async requireVerifiedEmployer(
    organizationId: string,
  ): Promise<EmployerProfileDocument> {
    const employer = await this.employers
      .findOne({ organizationId, status: EmployerProfileStatus.ACTIVE })
      .exec();
    const now = Date.now();
    const verified = employer?.verificationBadges.some(
      (badge) =>
        [VerificationBadgeType.DOMAIN, VerificationBadgeType.IDENTITY].includes(
          badge.type,
        ) &&
        badge.status === VerificationBadgeStatus.VERIFIED &&
        (!badge.expiresAt || badge.expiresAt.getTime() > now),
    );
    if (!employer || !verified) throw employerNotVerified();
    return employer;
  }

  async membership(
    organizationId: string,
    userId: string,
  ): Promise<OrganizationMemberDocument | null> {
    return this.members
      .findOne({ organizationId, userId, deletedAt: null })
      .exec();
  }

  async assertOrgAdmin(
    organizationId: string,
    actor: AuditContext,
  ): Promise<void> {
    const member = await this.membership(organizationId, actor.actorId);
    if (
      !member ||
      ![OrganizationRole.OWNER, OrganizationRole.ADMIN].includes(member.role)
    ) {
      throw accessDenied();
    }
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async requireOwned(
    organizationId: string,
    programId: string,
    actor: AuditContext,
  ): Promise<ReferralProgramDocument> {
    await this.assertOrgAdmin(organizationId, actor);
    const program = await this.programs
      .findOne({ _id: programId, organizationId })
      .exec();
    if (!program) throw programNotFound();
    return program;
  }

  /** Compare-and-set on revision and status: one of two racing edits wins. */
  private async write(
    before: ReferralProgramDocument,
    expectedRevision: number,
    actor: AuditContext,
    update: Record<string, unknown>,
  ): Promise<ReferralProgramDocument> {
    const updated = await this.programs
      .findOneAndUpdate(
        { _id: before._id, revision: expectedRevision, status: before.status },
        { ...update, $inc: { revision: 1 } },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (!updated) throw staleRevision();
    await this.record(updated, before, actor);
    return updated;
  }

  /** The same role version must always describe the same role. */
  private assertRoleVersion(
    program: ReferralProgramDocument,
    role: ProgramTerms['eligibleRoles'][number],
  ): void {
    for (const { terms } of program.versions) {
      const previous = terms.eligibleRoles.find(
        (r) => r.opportunityId === role.opportunityId,
      );
      if (
        previous &&
        (role.opportunityVersion < previous.opportunityVersion ||
          (role.opportunityVersion === previous.opportunityVersion &&
            role.title !== previous.title))
      ) {
        throw termsInvalid(
          'A changed role needs a higher opportunityVersion than before',
        );
      }
    }
  }

  /** Never publish a payment promise the reward module cannot settle. */
  private async matchReward(
    employer: EmployerProfileDocument,
    { reward }: ProgramTerms,
  ): Promise<number | null> {
    if (reward.amount === 0) return null;
    const programme = await this.rewardProgrammes
      .findOne({
        tenantId: employer.organizationId,
        employerId: `employer:${employer._id.toString()}`,
        isActive: true,
      })
      .exec();
    if (
      !programme ||
      programme.assetCode !== reward.assetCode ||
      programme.maxRewardAmount < reward.amount ||
      programme.retentionDays !== reward.retentionDays
    ) {
      throw rewardNotFunded();
    }
    return programme.version;
  }

  private async record(
    program: ReferralProgramDocument,
    before: ReferralProgramDocument | null,
    actor: AuditContext,
  ): Promise<void> {
    const snapshot = (p: ReferralProgramDocument) => ({
      status: p.status,
      revision: p.revision,
      publishedVersion: p.versions.length,
    });
    await this.audit.record({
      action: AuditAction.EMPLOYER_REFERRAL_PROGRAM_CHANGED,
      context: actor,
      target: { type: TARGET, id: program._id.toString() },
      before: before ? snapshot(before) : null,
      after: snapshot(program),
    });
  }
}

export function assertModerator(actor: AuditContext): void {
  const decision = authorizeCareerAction({
    role: mapPlatformRoleToCareerRole(actor.actorRole),
    permission: 'moderation:act',
    actorId: actor.actorId,
  });
  if (!decision.allowed) throw accessDenied();
}

export function publishedVersion(
  program: ReferralProgramDocument,
  version = program.versions.length,
): ProgramVersion {
  const found = program.versions[version - 1];
  if (!found) throw programNotFound();
  return found;
}

export function toPublishedView(
  program: ReferralProgramDocument,
  version?: number,
): PublishedProgramDto {
  const published = publishedVersion(program, version);
  return {
    programId: program._id.toString(),
    organizationId: program.organizationId,
    status: program.status,
    version: published.version,
    digest: published.digest,
    publishedAt: published.publishedAt,
    terms: toTerms(published.terms),
  };
}

function toAdminView(program: ReferralProgramDocument): ProgramAdminDto {
  return {
    programId: program._id.toString(),
    status: program.status,
    revision: program.revision,
    draft: toTerms(program.draft),
    versions: program.versions.map((v) => toPublishedView(program, v.version)),
  };
}

/** Plain, normalized copy: what is digested is exactly what is stored. */
function toTerms(input: ProgramTermsDto | ProgramTerms): ProgramTerms {
  const { reward } = input;
  if (reward.amount > 0 !== Boolean(reward.assetCode)) {
    throw termsInvalid(
      'assetCode is required for a paid reward and not allowed otherwise',
    );
  }
  if (
    (reward.milestone === RewardMilestone.RETENTION_COMPLETED) !==
    reward.retentionDays > 0
  ) {
    throw termsInvalid(
      'retentionDays must be above 0 only for the retention_completed milestone',
    );
  }
  return {
    name: input.name,
    termsText: input.termsText,
    eligibleRoles: [...input.eligibleRoles]
      .map((role) => ({
        opportunityId: role.opportunityId,
        opportunityVersion: role.opportunityVersion,
        title: role.title,
      }))
      .sort((a, b) => (a.opportunityId < b.opportunityId ? -1 : 1)),
    referrerRules: {
      audience: input.referrerRules.audience,
      maxOpenPerReferrer: input.referrerRules.maxOpenPerReferrer,
    },
    attributionWindowDays: input.attributionWindowDays,
    duplicateHandling: input.duplicateHandling,
    reward: {
      milestone: reward.milestone,
      retentionDays: reward.retentionDays,
      amount: reward.amount,
      assetCode: reward.assetCode ?? null,
    },
    maxReferrals: input.maxReferrals,
    exclusions: {
      organizationRoles: [...input.exclusions.organizationRoles].sort(),
      conflicts: [...input.exclusions.conflicts].sort(),
      candidateCooldownDays: input.exclusions.candidateCooldownDays,
    },
  };
}
