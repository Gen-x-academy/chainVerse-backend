import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model } from 'mongoose';
import {
  authorizeCareerAction,
  mapPlatformRoleToCareerRole,
} from '../career/access/career-access';
import { AuditAction } from '../common/audit/audit-action.enum';
import {
  systemAuditContext,
  type AuditContext,
} from '../common/audit/audit-context';
import { AuditService } from '../common/audit/audit.service';
import { Role } from '../common/enums/role.enum';
import { DomainException } from '../common/errors/domain.exception';
import {
  EmployerReferral,
  type EmployerReferralDocument,
  type ReferralActorType,
} from './employer-referral.schema';
import {
  CANDIDATE_CONSENT_VERSION,
  DAY_MS,
  DuplicateHandling,
  HOLDING_STATUSES,
  INVITE_TTL_MS,
  ORPHAN_SLOT_MS,
  ProgramStatus,
  REFERRAL_TRANSITIONS,
  ReferralConflict,
  ReferralReason,
  ReferralStatus,
  ReferrerAudience,
} from './referral-program.domain';
import type {
  AcceptReferralDto,
  AttributeReferralDto,
  CreatedReferralDto,
  CreateReferralDto,
  InvitePreviewDto,
  PageQueryDto,
  ReferralPageDto,
  ReferralViewDto,
} from './referral-program.dto';
import {
  accessDenied,
  capReached,
  disclosureRequired,
  duplicateReferral,
  idempotencyConflict,
  invalidState,
  isDuplicateKey,
  notEligible,
  programNotFound,
  referralNotFound,
  selfReferral,
  staleRevision,
  undisclosedConflict,
} from './referral-program.errors';
import {
  ReferralProgram,
  type ProgramTerms,
  type ReferralProgramDocument,
} from './referral-program.schema';
import {
  assertModerator,
  publishedVersion,
  ReferralProgramService,
  toPublishedView,
} from './referral-program.service';
import { ReferralInviteService } from './referral-invite.service';

export const EMPLOYER_REFERRAL_EVENT =
  'career.employer_referral.status_changed';
const TARGET = 'employer_referral';
const MAX_ATTEMPTS = 5;
const JOB_BATCH = 100;
const S = ReferralStatus;
const R = ReferralReason;

interface TransitionInput {
  to: ReferralStatus;
  actorType: ReferralActorType;
  context: AuditContext;
  reason?: ReferralReason;
  /** Extra conditions that must still hold at write time. */
  where?: Record<string, unknown>;
  set?: Record<string, unknown>;
}

@Injectable()
export class EmployerReferralService {
  private readonly logger = new Logger(EmployerReferralService.name);

  constructor(
    @InjectModel(EmployerReferral.name)
    private readonly referrals: Model<EmployerReferralDocument>,
    @InjectModel(ReferralProgram.name)
    private readonly programs: Model<ReferralProgramDocument>,
    private readonly programService: ReferralProgramService,
    private readonly invites: ReferralInviteService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  // ── Referrer ──────────────────────────────────────────────────────────────

  async create(
    programId: string,
    dto: CreateReferralDto,
    actor: AuditContext,
  ): Promise<CreatedReferralDto> {
    if (!([Role.STUDENT, Role.TUTOR] as string[]).includes(actor.actorRole)) {
      throw accessDenied();
    }
    const conflicts = [...dto.conflicts].sort();
    const replay = await this.replay(programId, dto, conflicts, actor);
    if (replay) return replay;

    const program = await this.programService.requirePublished(programId);
    const current = publishedVersion(program);
    if (dto.programDigest !== current.digest) throw staleRevision();
    const { terms } = current;
    const role = terms.eligibleRoles.find(
      (r) => r.opportunityId === dto.opportunityId,
    );
    if (!role) throw notEligible('This role is not part of the program');
    await this.assertRoleOpen(program.organizationId, role.opportunityId);
    await this.assertReferrerEligible(program, terms, conflicts, actor);

    // A unique slot per open referral enforces the cap without a counter.
    const slots = Array.from(
      { length: terms.referrerRules.maxOpenPerReferrer },
      (_, n) => `${programId}:${actor.actorId}:${n}`,
    );
    for (;;) {
      const taken = await this.referrals
        .distinct('referrerSlot', { referrerSlot: { $in: slots } })
        .exec();
      const referrerSlot = slots.find((slot) => !taken.includes(slot));
      if (!referrerSlot) {
        throw capReached(
          'You have reached your open referrals for this program',
        );
      }
      try {
        const now = new Date();
        const doc = await this.referrals.create({
          organizationId: program.organizationId,
          programId,
          programVersion: current.version,
          programDigest: current.digest,
          opportunityId: role.opportunityId,
          opportunityVersion: role.opportunityVersion,
          referrerId: actor.actorId,
          disclosedConflicts: conflicts,
          idempotencyKey: dto.idempotencyKey,
          inviteExpiresAt: new Date(now.getTime() + INVITE_TTL_MS),
          referrerSlot,
          history: [
            {
              revision: 1,
              from: null,
              to: S.INVITED,
              actorType: 'referrer',
              reason: null,
              at: now,
            },
          ],
        });
        await this.recordStatus(doc, null, actor);
        await this.publish(doc);
        return this.created(doc);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        // Either a retry of this request won, or the slot was just taken.
        const winner = await this.replay(programId, dto, conflicts, actor);
        if (winner) return winner;
      }
    }
  }

  async listMine(
    actor: AuditContext,
    query: PageQueryDto,
  ): Promise<ReferralPageDto> {
    return this.page({ referrerId: actor.actorId }, query, (doc) =>
      this.view(doc),
    );
  }

  async cancel(id: string, actor: AuditContext): Promise<ReferralViewDto> {
    const doc = await this.findOwned({ _id: id, referrerId: actor.actorId });
    return this.view(
      await this.transition(doc, {
        to: S.CANCELLED,
        actorType: 'referrer',
        context: actor,
      }),
    );
  }

  // ── Candidate ─────────────────────────────────────────────────────────────

  async inspect(
    invite: string,
    actor: AuditContext,
  ): Promise<InvitePreviewDto> {
    assertCandidate(actor);
    const doc = await this.fromInvite(invite, actor);
    if (doc.status !== S.INVITED && doc.candidateId !== actor.actorId) {
      throw referralNotFound();
    }
    const program = await this.programs.findById(doc.programId).exec();
    if (!program) throw referralNotFound();
    return {
      referralId: doc._id.toString(),
      opportunityId: doc.opportunityId,
      inviteExpiresAt: doc.inviteExpiresAt,
      program: toPublishedView(program, doc.programVersion),
    };
  }

  /** Consent to be referred. Disclosure to the employer is a separate choice. */
  async accept(
    dto: AcceptReferralDto,
    actor: AuditContext,
  ): Promise<ReferralViewDto> {
    assertCandidate(actor);
    const doc = await this.fromInvite(dto.invite, actor);
    if (dto.programDigest !== doc.programDigest) throw staleRevision();
    if (doc.candidateId) {
      if (doc.candidateId !== actor.actorId) throw referralNotFound();
      if (!HOLDING_STATUSES.includes(doc.status)) {
        throw invalidState(`This referral is already ${doc.status}`);
      }
      return this.candidateView(doc); // retry
    }
    if (doc.referrerId === actor.actorId) throw selfReferral();

    const program = await this.programService.requirePublished(doc.programId);
    const { terms } = publishedVersion(program, doc.programVersion);
    await this.assertRoleOpen(doc.organizationId, doc.opportunityId);
    if (
      await this.programService.membership(doc.organizationId, actor.actorId)
    ) {
      throw notEligible('Members of the employer cannot be referred to it');
    }
    // Both sides answer independently; a mismatch ends the referral, so the
    // answer cannot be changed until it passes.
    if (dto.conflicts.some((c) => !doc.disclosedConflicts.includes(c))) {
      await this.transition(doc, {
        to: S.REJECTED,
        actorType: 'system',
        reason: R.UNDISCLOSED_CONFLICT,
        context: actor,
      });
      throw undisclosedConflict();
    }
    await this.assertCooldown(doc, terms, actor);

    const candidateClaim = [
      doc.organizationId,
      doc.opportunityId,
      actor.actorId,
    ].join(':');
    await this.assertReplaceable(candidateClaim, terms);
    await this.reserveSlot(doc, terms.maxReferrals);
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const holder = await this.assertReplaceable(candidateClaim, terms);
        if (holder) {
          await this.transition(holder, {
            to: S.SUPERSEDED,
            actorType: 'candidate',
            reason: R.LATER_REFERRAL_ACCEPTED,
            context: actor,
          });
        }
        const now = new Date();
        try {
          const accepted = await this.transition(doc, {
            to: S.ACCEPTED,
            actorType: 'candidate',
            context: actor,
            where: { candidateId: null, inviteExpiresAt: { $gt: now } },
            set: {
              candidateId: actor.actorId,
              candidateClaim,
              consentVersion: CANDIDATE_CONSENT_VERSION,
              acceptedAt: now,
              attributionExpiresAt: new Date(
                now.getTime() + terms.attributionWindowDays * DAY_MS,
              ),
              disclosedToEmployer: dto.discloseToEmployer,
              disclosureChangedAt: now,
            },
          });
          // Someone else holding the same link may have accepted first.
          if (accepted.candidateId !== actor.actorId) throw referralNotFound();
          return this.candidateView(accepted);
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
        }
      }
      throw duplicateReferral('You already accepted a referral for this role');
    } finally {
      await this.releaseSlot(doc);
    }
  }

  async decline(invite: string, actor: AuditContext): Promise<ReferralViewDto> {
    assertCandidate(actor);
    const doc = await this.fromInvite(invite, actor);
    if (doc.referrerId === actor.actorId) throw selfReferral();
    if (doc.status !== S.INVITED && doc.status !== S.DECLINED) {
      throw referralNotFound();
    }
    return this.view(
      await this.transition(doc, {
        to: S.DECLINED,
        actorType: 'candidate',
        context: actor,
      }),
    );
  }

  async listAboutMe(
    actor: AuditContext,
    query: PageQueryDto,
  ): Promise<ReferralPageDto> {
    assertCandidate(actor);
    return this.page({ candidateId: actor.actorId }, query, (doc) =>
      this.candidateView(doc),
    );
  }

  /** Works for the life of the referral, including after attribution. */
  async changeDisclosure(
    id: string,
    discloseToEmployer: boolean,
    actor: AuditContext,
  ): Promise<ReferralViewDto> {
    assertCandidate(actor);
    const doc = await this.findOwned({ _id: id, candidateId: actor.actorId });
    const updated = await this.referrals
      .findOneAndUpdate(
        { _id: id, disclosedToEmployer: !discloseToEmployer },
        {
          $set: {
            disclosedToEmployer: discloseToEmployer,
            disclosureChangedAt: new Date(),
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!updated) return this.candidateView(doc);
    await this.audit.record({
      action: AuditAction.EMPLOYER_REFERRAL_DISCLOSURE_CHANGED,
      context: actor,
      target: { type: TARGET, id },
      after: { disclosedToEmployer: discloseToEmployer },
    });
    return this.candidateView(updated);
  }

  async withdraw(id: string, actor: AuditContext): Promise<ReferralViewDto> {
    assertCandidate(actor);
    const doc = await this.findOwned({ _id: id, candidateId: actor.actorId });
    return this.candidateView(
      await this.transition(doc, {
        to: S.WITHDRAWN,
        actorType: 'candidate',
        context: actor,
        set: { disclosedToEmployer: false, disclosureChangedAt: new Date() },
      }),
    );
  }

  // ── Employer ──────────────────────────────────────────────────────────────

  async listForEmployer(
    organizationId: string,
    actor: AuditContext,
    query: PageQueryDto,
  ): Promise<ReferralPageDto> {
    await this.programService.assertOrgAdmin(organizationId, actor);
    return this.page({ organizationId }, query, (doc) =>
      this.employerView(doc),
    );
  }

  /** Confirm the milestone. One placement can be credited only once. */
  async attribute(
    organizationId: string,
    id: string,
    dto: AttributeReferralDto,
    actor: AuditContext,
  ): Promise<ReferralViewDto> {
    await this.programService.assertOrgAdmin(organizationId, actor);
    const doc = await this.findOwned({ _id: id, organizationId });
    if ([doc.referrerId, doc.candidateId].includes(actor.actorId)) {
      throw accessDenied(); // no one credits their own referral
    }
    if (doc.status === S.ATTRIBUTED) {
      if (doc.placementId === dto.placementId) return this.employerView(doc);
      throw invalidState('This referral is credited to another placement');
    }
    if (doc.status !== S.ACCEPTED) {
      throw invalidState(`A referral that is ${doc.status} cannot be credited`);
    }
    if (!doc.disclosedToEmployer) throw disclosureRequired();
    const program = await this.programs.findById(doc.programId).exec();
    if (!program) throw programNotFound();
    if (program.status === ProgramStatus.SUSPENDED) {
      throw invalidState('The program is suspended');
    }
    const { terms } = publishedVersion(program, doc.programVersion);
    if (dto.milestone !== terms.reward.milestone) {
      throw notEligible('This is not the milestone the program requires');
    }
    const now = new Date();
    if (!doc.attributionExpiresAt || doc.attributionExpiresAt <= now) {
      throw invalidState('The attribution window has ended');
    }
    try {
      const updated = await this.transition(doc, {
        to: S.ATTRIBUTED,
        actorType: 'employer',
        context: actor,
        where: {
          disclosedToEmployer: true,
          attributionExpiresAt: { $gt: now },
        },
        set: {
          attributedAt: now,
          placementId: dto.placementId,
          placementClaim: `${organizationId}:${dto.placementId}`,
        },
      });
      if (updated.placementId !== dto.placementId) {
        throw invalidState('This referral is credited to another placement');
      }
      return this.employerView(updated);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw duplicateReferral('This placement is already credited');
    }
  }

  // ── Moderation ────────────────────────────────────────────────────────────

  async reject(
    id: string,
    reason: ReferralReason,
    actor: AuditContext,
  ): Promise<ReferralViewDto> {
    assertModerator(actor);
    const doc = await this.findOwned({ _id: id });
    if (
      [doc.referrerId, doc.candidateId].includes(actor.actorId) ||
      (await this.programService.membership(doc.organizationId, actor.actorId))
    ) {
      throw accessDenied();
    }
    const updated = await this.transition(doc, {
      to: S.REJECTED,
      actorType: 'moderator',
      reason,
      context: actor,
    });
    return {
      ...this.view(updated),
      disclosedConflicts: updated.disclosedConflicts,
      history: toHistory(updated),
    };
  }

  // ── Jobs ──────────────────────────────────────────────────────────────────

  /** Compare-and-set throughout, so replicas may run this concurrently. */
  @Cron(CronExpression.EVERY_10_MINUTES, {
    name: 'employer-referral-lifecycle',
  })
  async runLifecycleJobs(now = new Date()): Promise<{
    invitesExpired: number;
    windowsEnded: number;
    slotsFreed: number;
    published: number;
  }> {
    const invitesExpired = await this.expire(
      { status: S.INVITED, inviteExpiresAt: { $lte: now } },
      R.INVITE_EXPIRED,
    );
    const windowsEnded = await this.expire(
      { status: S.ACCEPTED, attributionExpiresAt: { $lte: now } },
      R.ATTRIBUTION_WINDOW_ENDED,
    );

    // Slots left behind by a crash between reserving and accepting.
    const cutoff = new Date(now.getTime() - ORPHAN_SLOT_MS);
    const programs = await this.programs
      .find({ 'slots.at': { $lte: cutoff } })
      .select('+slots')
      .limit(JOB_BATCH)
      .exec();
    let slotsFreed = 0;
    for (const program of programs) {
      const old = program.slots
        .filter((slot) => slot.at <= cutoff)
        .map((slot) => slot.referralId);
      const holding = await this.referrals
        .find({ _id: { $in: old }, status: { $in: HOLDING_STATUSES } })
        .distinct('_id')
        .exec();
      const held = new Set(holding.map(String));
      const orphans = old.filter((id) => !held.has(id));
      if (!orphans.length) continue;
      await this.programs
        .updateOne(
          { _id: program._id },
          { $pull: { slots: { referralId: { $in: orphans } } } },
        )
        .exec();
      slotsFreed += orphans.length;
    }

    // Events lost to a crash or a failing listener.
    const pending = await this.referrals
      .find({ $expr: { $lt: ['$publishedRevision', '$revision'] } })
      .limit(JOB_BATCH)
      .exec();
    let published = 0;
    for (const doc of pending) if (await this.publish(doc)) published++;
    return { invitesExpired, windowsEnded, slotsFreed, published };
  }

  private async expire(
    filter: Record<string, unknown>,
    reason: ReferralReason,
  ): Promise<number> {
    const due = await this.referrals.find(filter).limit(JOB_BATCH).exec();
    let count = 0;
    for (const doc of due) {
      try {
        await this.transition(doc, {
          to: S.EXPIRED,
          actorType: 'system',
          reason,
          context: systemAuditContext(),
          where: filter,
        });
        count++;
      } catch (error) {
        const code =
          error instanceof DomainException ? 'STATE_CHANGED' : 'EXPIRE_FAILED';
        this.logger.warn(
          `Referral expiry skipped id=${doc._id.toString()} code=${code}`,
        );
      }
    }
    return count;
  }

  // ── Rules ─────────────────────────────────────────────────────────────────

  private async assertRoleOpen(
    organizationId: string,
    opportunityId: string,
  ): Promise<void> {
    const employer =
      await this.programService.requireVerifiedEmployer(organizationId);
    if (!employer.activeOpportunityIds.includes(opportunityId)) {
      throw notEligible('This role is no longer open');
    }
  }

  private async assertReferrerEligible(
    program: ReferralProgramDocument,
    terms: ProgramTerms,
    conflicts: ReferralConflict[],
    actor: AuditContext,
  ): Promise<void> {
    const member = await this.programService.membership(
      program.organizationId,
      actor.actorId,
    );
    const { audience } = terms.referrerRules;
    if (
      (audience === ReferrerAudience.ORGANIZATION_MEMBERS && !member) ||
      (audience === ReferrerAudience.EXTERNAL_ONLY && member) ||
      (member && terms.exclusions.organizationRoles.includes(member.role))
    ) {
      throw notEligible('You are not eligible to refer in this program');
    }
    if (member && !conflicts.includes(ReferralConflict.EMPLOYER_STAFF)) {
      throw undisclosedConflict();
    }
    if (conflicts.some((c) => terms.exclusions.conflicts.includes(c))) {
      throw notEligible('The program does not allow a disclosed conflict');
    }
  }

  private async assertCooldown(
    doc: EmployerReferralDocument,
    terms: ProgramTerms,
    actor: AuditContext,
  ): Promise<void> {
    const days = terms.exclusions.candidateCooldownDays;
    if (!days) return;
    const recent = await this.referrals
      .exists({
        organizationId: doc.organizationId,
        candidateId: actor.actorId,
        status: S.ATTRIBUTED,
        attributedAt: { $gt: new Date(Date.now() - days * DAY_MS) },
      })
      .exec();
    if (recent) {
      throw notEligible('You were recently hired through a referral here');
    }
  }

  /** Returns the referral to supersede, or throws when it must be kept. */
  private async assertReplaceable(
    candidateClaim: string,
    terms: ProgramTerms,
  ): Promise<EmployerReferralDocument | null> {
    const holder = await this.referrals.findOne({ candidateClaim }).exec();
    if (
      holder &&
      (holder.status === S.ATTRIBUTED ||
        terms.duplicateHandling === DuplicateHandling.FIRST_ACCEPTED)
    ) {
      throw duplicateReferral('You already accepted a referral for this role');
    }
    return holder;
  }

  private async reserveSlot(
    doc: EmployerReferralDocument,
    cap: number,
  ): Promise<void> {
    const referralId = doc._id.toString();
    const reserved = await this.programs
      .updateOne(
        {
          _id: doc.programId,
          'slots.referralId': { $ne: referralId },
          [`slots.${cap - 1}`]: { $exists: false },
        },
        { $push: { slots: { referralId, at: new Date() } } },
      )
      .exec();
    if (reserved.modifiedCount === 1) return;
    const mine = await this.programs
      .exists({ _id: doc.programId, 'slots.referralId': referralId })
      .exec();
    if (!mine) throw capReached('This program has reached its referral limit');
  }

  /** No-op while the referral still holds its slot. */
  private async releaseSlot(doc: EmployerReferralDocument): Promise<void> {
    const holding = await this.referrals
      .exists({ _id: doc._id, status: { $in: HOLDING_STATUSES } })
      .exec();
    if (holding) return;
    await this.programs
      .updateOne(
        { _id: doc.programId },
        { $pull: { slots: { referralId: doc._id.toString() } } },
      )
      .exec();
  }

  // ── State ─────────────────────────────────────────────────────────────────

  /** The only way status changes. Already being there is a no-op success. */
  private async transition(
    initial: EmployerReferralDocument,
    input: TransitionInput,
  ): Promise<EmployerReferralDocument> {
    let doc: EmployerReferralDocument | null = initial;
    for (let attempt = 0; attempt < MAX_ATTEMPTS && doc; attempt++) {
      if (doc.status === input.to) return doc;
      if (!REFERRAL_TRANSITIONS[doc.status].includes(input.to)) {
        throw invalidState(
          `A referral that is ${doc.status} cannot become ${input.to}`,
        );
      }
      const now = new Date();
      const released = !HOLDING_STATUSES.includes(input.to);
      const updated = await this.referrals
        .findOneAndUpdate(
          {
            ...input.where,
            _id: doc._id,
            status: doc.status,
            revision: doc.revision,
          },
          {
            $set: { ...input.set, status: input.to },
            $inc: { revision: 1 },
            $push: {
              history: {
                revision: doc.revision + 1,
                from: doc.status,
                to: input.to,
                actorType: input.actorType,
                reason: input.reason ?? null,
                at: now,
              },
            },
            // The referrer's open slot also frees up once credited.
            ...(released
              ? {
                  $unset: {
                    candidateClaim: 1,
                    placementClaim: 1,
                    referrerSlot: 1,
                  },
                }
              : input.to === S.ATTRIBUTED
                ? { $unset: { referrerSlot: 1 } }
                : {}),
          },
          { returnDocument: 'after' },
        )
        .exec();
      if (updated) {
        if (released) await this.releaseSlot(updated);
        await this.recordStatus(
          updated,
          doc.status,
          input.context,
          input.reason,
        );
        await this.publish(updated);
        return updated;
      }
      const revision: number = doc.revision;
      doc = await this.referrals.findById(initial._id).exec();
      // Same revision means a `where` condition failed, not a lost race.
      if (doc?.revision === revision) break;
    }
    throw invalidState('The referral changed; reload and try again');
  }

  /** Claim the revision, then emit; release the claim if a listener throws. */
  private async publish(doc: EmployerReferralDocument): Promise<boolean> {
    const claim = await this.referrals
      .updateOne(
        { _id: doc._id, publishedRevision: { $lt: doc.revision } },
        { $set: { publishedRevision: doc.revision } },
      )
      .exec();
    if (claim.modifiedCount !== 1) return false;
    const referralId = doc._id.toString();
    try {
      this.events.emit(EMPLOYER_REFERRAL_EVENT, {
        eventId: `${referralId}:${doc.revision}`,
        referralId,
        organizationId: doc.organizationId,
        programId: doc.programId,
        programVersion: doc.programVersion,
        status: doc.status,
        revision: doc.revision,
      });
      return true;
    } catch {
      await this.referrals
        .updateOne(
          { _id: doc._id, publishedRevision: doc.revision },
          { $set: { publishedRevision: doc.revision - 1 } },
        )
        .exec();
      this.logger.warn(
        `Referral event deferred id=${referralId} code=PUBLISH_FAILED`,
      );
      return false;
    }
  }

  private async recordStatus(
    doc: EmployerReferralDocument,
    from: ReferralStatus | null,
    context: AuditContext,
    reason?: ReferralReason,
  ): Promise<void> {
    await this.audit.record({
      action: AuditAction.EMPLOYER_REFERRAL_STATUS_CHANGED,
      context,
      target: { type: TARGET, id: doc._id.toString() },
      before: from ? { status: from } : null,
      after: {
        status: doc.status,
        revision: doc.revision,
        programId: doc.programId,
        programVersion: doc.programVersion,
      },
      reason: reason ?? null,
    });
  }

  // ── Lookups and views ─────────────────────────────────────────────────────

  private async replay(
    programId: string,
    dto: CreateReferralDto,
    conflicts: ReferralConflict[],
    actor: AuditContext,
  ): Promise<CreatedReferralDto | null> {
    const existing = await this.referrals
      .findOne({
        programId,
        referrerId: actor.actorId,
        idempotencyKey: dto.idempotencyKey,
      })
      .exec();
    if (!existing) return null;
    if (
      existing.opportunityId !== dto.opportunityId ||
      existing.programDigest !== dto.programDigest ||
      existing.disclosedConflicts.join() !== conflicts.join()
    ) {
      throw idempotencyConflict();
    }
    return this.created(existing);
  }

  private async fromInvite(
    invite: string,
    actor: AuditContext,
  ): Promise<EmployerReferralDocument> {
    const payload = this.invites.verify(invite);
    const doc = payload && (await this.referrals.findById(payload.id).exec());
    if (
      !doc ||
      doc.programDigest !== payload.digest ||
      (doc.candidateId && doc.candidateId !== actor.actorId)
    ) {
      throw referralNotFound();
    }
    return doc;
  }

  private async findOwned(
    filter: Record<string, unknown>,
  ): Promise<EmployerReferralDocument> {
    const doc = await this.referrals.findOne(filter).exec();
    if (!doc) throw referralNotFound();
    return doc;
  }

  private async page(
    filter: Record<string, unknown>,
    query: PageQueryDto,
    view: (doc: EmployerReferralDocument) => ReferralViewDto,
  ): Promise<ReferralPageDto> {
    const limit = query.limit ?? 50;
    const docs = await this.referrals
      .find({
        ...filter,
        ...(query.cursor ? { _id: { $lt: query.cursor } } : {}),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .exec();
    return {
      items: docs.slice(0, limit).map(view),
      nextCursor: docs.length > limit ? docs[limit - 1]._id.toString() : null,
    };
  }

  private created(doc: EmployerReferralDocument): CreatedReferralDto {
    return {
      referral: this.view(doc),
      invite: this.invites.create({
        id: doc._id.toString(),
        digest: doc.programDigest,
        exp: doc.inviteExpiresAt.getTime(),
      }),
      inviteExpiresAt: doc.inviteExpiresAt,
    };
  }

  /** Common fields, and all a referrer sees: never who accepted. */
  private view(doc: EmployerReferralDocument): ReferralViewDto {
    return {
      id: doc._id.toString(),
      programId: doc.programId,
      programVersion: doc.programVersion,
      programDigest: doc.programDigest,
      opportunityId: doc.opportunityId,
      opportunityVersion: doc.opportunityVersion,
      status: doc.status,
      attributionExpiresAt: doc.attributionExpiresAt,
      attributedAt: doc.attributedAt,
    };
  }

  private candidateView(doc: EmployerReferralDocument): ReferralViewDto {
    return {
      ...this.view(doc),
      disclosedToEmployer: doc.disclosedToEmployer,
      history: toHistory(doc),
    };
  }

  /** Until the candidate agrees, the employer learns only that one exists. */
  private employerView(doc: EmployerReferralDocument): ReferralViewDto {
    return {
      ...this.view(doc),
      disclosedToEmployer: doc.disclosedToEmployer,
      ...(doc.disclosedToEmployer && doc.candidateId
        ? {
            candidateId: doc.candidateId,
            referrerId: doc.referrerId,
            disclosedConflicts: doc.disclosedConflicts,
          }
        : {}),
    };
  }
}

function assertCandidate(actor: AuditContext): void {
  const decision = authorizeCareerAction({
    role: mapPlatformRoleToCareerRole(actor.actorRole),
    permission: 'application:create',
    actorId: actor.actorId,
    ownerId: actor.actorId,
  });
  if (!decision.allowed) throw accessDenied();
}

function toHistory(doc: EmployerReferralDocument) {
  return doc.history.map((h) => ({
    revision: h.revision,
    from: h.from,
    to: h.to,
    actorType: h.actorType,
    reason: h.reason,
    at: h.at,
  }));
}
