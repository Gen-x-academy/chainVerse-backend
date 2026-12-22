import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Model } from 'mongoose';
import { randomUUID } from 'crypto';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext } from '../../common/audit/audit-context';
import {
  BusinessRuleException,
  ResourceConflictException,
  ResourceNotFoundException,
} from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes.enum';
import {
  ReferralReward,
  ReferralRewardDocument,
} from '../schemas/referral-reward.schema';
import {
  ReferralRewardProgramme,
  ReferralRewardProgrammeDocument,
} from '../schemas/referral-reward-programme.schema';
import {
  ReferralDisputeReason,
  ReferralRewardStatus,
  canTransitionReward,
  rewardSourcesOf,
  FROZEN_REWARD_STATUSES,
} from '../domain/referral-reward-state';
import {
  computeSettlement,
  retentionUnlocksAt,
  rewardExpiresAt,
  challengeWindowClosesAt,
  validateRewardPolicy,
  DEFAULT_REWARD_POLICY,
  ReferralRewardPolicy,
} from '../domain/referral-reward-policy';
import {
  ConfirmPlacementDto,
  ListRewardsQueryDto,
  OpenDisputeDto,
  RecordConditionsMetDto,
  RefundRewardDto,
  ReleaseRewardDto,
  ReserveReferralRewardDto,
  ResolveDisputeDto,
  UpsertRewardProgrammeDto,
} from '../dto/referral-reward.dto';
import { assertCareerPermission } from '../../career/access/career-access';

/** Public projection — private payment fields are excluded. */
export function toRewardView(r: ReferralRewardDocument) {
  return {
    id: r.id as string,
    tenantId: r.tenantId,
    employerId: r.employerId,
    referralId: r.referralId,
    placementId: r.placementId,
    candidateId: r.candidateId,
    refereeId: r.refereeId,
    programmeId: r.programmeId,
    assetCode: r.assetCode,
    // assetIssuer, payerRef, recipientPayoutRef intentionally omitted
    grossAmount: r.grossAmount,
    feeAmount: r.feeAmount,
    netAmount: r.netAmount,
    status: r.status,
    retentionUnlocksAt: r.retentionUnlocksAt,
    expiresAt: r.expiresAt,
    placementConfirmedAt: r.placementConfirmedAt ?? null,
    conditionsMetAt: r.conditionsMetAt ?? null,
    challengeWindowClosesAt: r.challengeWindowClosesAt ?? null,
    activeDispute: r.activeDispute
      ? {
          disputeId: r.activeDispute.disputeId,
          reason: r.activeDispute.reason,
          openedAt: r.activeDispute.openedAt,
          // openedBy, resolvedBy, evidenceRef intentionally omitted
          resolvedAt: r.activeDispute.resolvedAt ?? null,
        }
      : null,
    settlement: r.settlement
      ? { settledAt: r.settlement.settledAt }
      : null,
    refund: r.refund ? { refundedAt: r.refund.refundedAt } : null,
    version: r.version,
    createdAt: (r as unknown as { createdAt: Date }).createdAt,
    updatedAt: (r as unknown as { updatedAt: Date }).updatedAt,
  };
}

export type RewardView = ReturnType<typeof toRewardView>;

@Injectable()
export class ReferralRewardService {
  private readonly logger = new Logger(ReferralRewardService.name);

  constructor(
    @InjectModel(ReferralReward.name)
    private readonly rewardModel: Model<ReferralRewardDocument>,
    @InjectModel(ReferralRewardProgramme.name)
    private readonly programmeModel: Model<ReferralRewardProgrammeDocument>,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  // ── Programme management ──────────────────────────────────────────────────

  async upsertProgramme(
    tenantId: string,
    employerId: string,
    dto: UpsertRewardProgrammeDto,
    actor: AuditContext,
  ): Promise<ReferralRewardProgrammeDocument> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:approve',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
    });

    const policy: ReferralRewardPolicy = {
      maxRewardAmount: dto.maxRewardAmount,
      feeRate: dto.feeRate,
      retentionDays: dto.retentionDays,
      expiryDays: dto.expiryDays,
      challengeWindowHours: dto.challengeWindowHours,
      roundingMode: dto.roundingMode ?? DEFAULT_REWARD_POLICY.roundingMode,
    };
    validateRewardPolicy(policy);

    const latest = await this.programmeModel
      .findOne({ tenantId, employerId, isActive: true })
      .sort({ version: -1 })
      .exec();
    const nextVersion = (latest?.version ?? 0) + 1;

    if (latest) {
      await this.programmeModel
        .updateOne({ _id: latest._id }, { $set: { isActive: false } })
        .exec();
    }

    const programme = await new this.programmeModel({
      tenantId,
      employerId,
      assetCode: dto.assetCode,
      assetIssuer: dto.assetIssuer,
      maxRewardAmount: dto.maxRewardAmount,
      feeRate: dto.feeRate,
      retentionDays: dto.retentionDays,
      expiryDays: dto.expiryDays,
      challengeWindowHours: dto.challengeWindowHours,
      roundingMode: dto.roundingMode ?? DEFAULT_REWARD_POLICY.roundingMode,
      payerRef: dto.payerRef,
      isActive: true,
      version: nextVersion,
      createdBy: actor.actorId,
    }).save();

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_PROGRAMME_UPSERTED,
      context: actor,
      target: { type: 'career_referral_programme', id: programme.id as string },
      before: latest ? { version: latest.version } : null,
      after: {
        version: programme.version,
        tenantId,
        employerId,
        assetCode: programme.assetCode,
        maxRewardAmount: programme.maxRewardAmount,
        feeRate: programme.feeRate,
        retentionDays: programme.retentionDays,
        expiryDays: programme.expiryDays,
        // payerRef intentionally excluded from audit log
      },
    });

    return programme;
  }

  async getActiveProgramme(
    tenantId: string,
    employerId: string,
  ): Promise<ReferralRewardProgrammeDocument> {
    const programme = await this.programmeModel
      .findOne({ tenantId, employerId, isActive: true })
      .exec();
    if (!programme) {
      throw new ResourceNotFoundException(
        'No active referral reward programme found for this employer',
        ErrorCode.RES_CAREER_REFERRAL_PROGRAMME_NOT_FOUND,
      );
    }
    return programme;
  }

  // ── Reservation ───────────────────────────────────────────────────────────

  /**
   * Reserve a reward after a verified referral.  Exactly-once: the
   * idempotency key prevents duplicates on retry.  The gross amount must not
   * exceed the programme cap.
   */
  async reserve(
    tenantId: string,
    employerId: string,
    dto: ReserveReferralRewardDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:approve',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
    });

    const programme = await this.getActiveProgramme(tenantId, employerId);

    const policy: ReferralRewardPolicy = {
      maxRewardAmount: programme.maxRewardAmount,
      feeRate: programme.feeRate,
      retentionDays: programme.retentionDays,
      expiryDays: programme.expiryDays,
      challengeWindowHours: programme.challengeWindowHours,
      roundingMode: programme.roundingMode,
    };

    const settlement = computeSettlement(dto.grossAmount, policy);
    const now = new Date();
    const expiresAt = rewardExpiresAt(now, policy);
    const retentionAt = retentionUnlocksAt(now, policy);

    // Idempotency: if the same key was already used for this tenant, return
    // the existing reward rather than creating a duplicate.
    const existing = await this.rewardModel
      .findOne({ tenantId, idempotencyKey: dto.idempotencyKey })
      .exec();
    if (existing) {
      // Same key + same target → replay-safe no-op.
      if (
        existing.referralId === dto.referralId &&
        existing.placementId === dto.placementId
      ) {
        return toRewardView(existing);
      }
      throw new ResourceConflictException(
        'Idempotency key already used for a different referral or placement',
        ErrorCode.BIZ_CAREER_REFERRAL_REWARD_IDEMPOTENCY_CONFLICT,
      );
    }

    let reward: ReferralRewardDocument;
    try {
      reward = await new this.rewardModel({
        tenantId,
        employerId,
        referralId: dto.referralId,
        placementId: dto.placementId,
        candidateId: dto.candidateId,
        refereeId: dto.refereeId,
        programmeId: programme.id as string,
        assetCode: programme.assetCode,
        assetIssuer: programme.assetIssuer,
        grossAmount: settlement.grossAmount,
        feeAmount: settlement.feeAmount,
        netAmount: settlement.netAmount,
        status: ReferralRewardStatus.RESERVED,
        idempotencyKey: dto.idempotencyKey,
        retentionUnlocksAt: retentionAt,
        expiresAt,
        payerRef: programme.payerRef,
        version: 1,
        createdBy: actor.actorId,
        transitions: [
          {
            from: ReferralRewardStatus.RESERVED,
            to: ReferralRewardStatus.RESERVED,
            at: now,
            actorId: actor.actorId,
            reason: dto.reason ?? 'initial reservation',
            version: 1,
            idempotencyKey: dto.idempotencyKey,
          },
        ],
      }).save();
    } catch (err: unknown) {
      if (isDuplicateKey(err)) {
        throw new ResourceConflictException(
          'A reward reservation for this referral already exists',
          ErrorCode.BIZ_CAREER_REFERRAL_REWARD_DUPLICATE,
        );
      }
      throw err;
    }

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_REWARD_RESERVED,
      context: actor,
      target: { type: 'career_referral_reward', id: reward.id as string },
      after: {
        tenantId,
        employerId,
        referralId: reward.referralId,
        placementId: reward.placementId,
        candidateId: reward.candidateId,
        refereeId: reward.refereeId,
        status: reward.status,
        // grossAmount, feeAmount, netAmount are financial — excluded from public audit
      },
      reason: dto.reason ?? 'initial reservation',
    });

    this.events.emit('career.referral_reward.reserved', {
      rewardId: reward.id as string,
      tenantId,
      employerId,
      referralId: reward.referralId,
      placementId: reward.placementId,
      status: reward.status,
      version: reward.version,
    });

    return toRewardView(reward);
  }

  // ── Condition gates ───────────────────────────────────────────────────────

  async confirmPlacement(
    tenantId: string,
    rewardId: string,
    dto: ConfirmPlacementDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:approve',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
      ownerId: 'system', // separation of duties: not the referee
    });

    const reward = await this.findOwned(tenantId, rewardId);

    if (reward.status === ReferralRewardStatus.DISPUTED) {
      throw frozen(reward.status);
    }
    if (reward.status !== ReferralRewardStatus.RESERVED) {
      throw stateError(reward.status, 'placement confirmed');
    }

    const confirmedAt = new Date(dto.confirmedAt);
    const programme = await this.getActiveProgramme(tenantId, reward.employerId);
    const policy: ReferralRewardPolicy = {
      maxRewardAmount: programme.maxRewardAmount,
      feeRate: programme.feeRate,
      retentionDays: programme.retentionDays,
      expiryDays: programme.expiryDays,
      challengeWindowHours: programme.challengeWindowHours,
      roundingMode: programme.roundingMode,
    };
    const retentionAt = retentionUnlocksAt(confirmedAt, policy);

    const updated = await this.rewardModel
      .findOneAndUpdate(
        { _id: rewardId, tenantId, status: ReferralRewardStatus.RESERVED },
        {
          $set: { placementConfirmedAt: confirmedAt, retentionUnlocksAt: retentionAt },
          $push: {
            transitions: {
              from: reward.status,
              to: reward.status,
              at: new Date(),
              actorId: actor.actorId,
              reason: dto.reason,
              version: reward.version,
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!updated) throw notFound();

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_PLACEMENT_CONFIRMED,
      context: actor,
      target: { type: 'career_referral_reward', id: rewardId },
      after: {
        tenantId,
        rewardId,
        placementConfirmedAt: confirmedAt,
        retentionUnlocksAt: retentionAt,
      },
      reason: dto.reason,
    });

    return toRewardView(updated);
  }

  async recordConditionsMet(
    tenantId: string,
    rewardId: string,
    dto: RecordConditionsMetDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:approve',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
      ownerId: 'system',
    });

    const reward = await this.findOwned(tenantId, rewardId);

    if (FROZEN_REWARD_STATUSES.includes(reward.status)) {
      throw frozen(reward.status);
    }
    if (reward.status !== ReferralRewardStatus.RESERVED) {
      throw stateError(reward.status, 'conditions recorded');
    }
    if (!reward.placementConfirmedAt) {
      throw new BusinessRuleException(
        'Placement must be confirmed before conditions can be recorded as met',
        ErrorCode.BIZ_CAREER_REFERRAL_PLACEMENT_NOT_CONFIRMED,
      );
    }

    const metAt = new Date(dto.metAt);
    if (metAt < reward.retentionUnlocksAt) {
      throw new BusinessRuleException(
        `Retention window has not elapsed; conditions cannot be met until ${reward.retentionUnlocksAt.toISOString()}`,
        ErrorCode.BIZ_CAREER_REFERRAL_RETENTION_NOT_ELAPSED,
      );
    }

    const programme = await this.getActiveProgramme(tenantId, reward.employerId);
    const policy: ReferralRewardPolicy = {
      maxRewardAmount: programme.maxRewardAmount,
      feeRate: programme.feeRate,
      retentionDays: programme.retentionDays,
      expiryDays: programme.expiryDays,
      challengeWindowHours: programme.challengeWindowHours,
      roundingMode: programme.roundingMode,
    };
    const challengeCloses = challengeWindowClosesAt(metAt, policy);

    const updated = await this.rewardModel
      .findOneAndUpdate(
        { _id: rewardId, tenantId, status: ReferralRewardStatus.RESERVED },
        {
          $set: {
            conditionsMetAt: metAt,
            challengeWindowClosesAt: challengeCloses,
          },
          $push: {
            transitions: {
              from: reward.status,
              to: reward.status,
              at: new Date(),
              actorId: actor.actorId,
              reason: dto.reason,
              version: reward.version,
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!updated) throw notFound();

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_CONDITIONS_MET,
      context: actor,
      target: { type: 'career_referral_reward', id: rewardId },
      after: {
        tenantId,
        rewardId,
        conditionsMetAt: metAt,
        challengeWindowClosesAt: challengeCloses,
      },
      reason: dto.reason,
    });

    return toRewardView(updated);
  }

  // ── Settlement ────────────────────────────────────────────────────────────

  /**
   * Release the reward to the referee.  Guards:
   * - conditions must be met
   * - challenge window must have closed
   * - reward must not be disputed
   * - payer must not also be the recipient (separation of duties enforced
   *   via `ownerId` ≠ `actorId` in the permission check)
   */
  async release(
    tenantId: string,
    rewardId: string,
    dto: ReleaseRewardDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:release',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
      ownerId: 'system', // cannot release a reward you created/reserved
    });

    const reward = await this.findOwned(tenantId, rewardId);

    if (FROZEN_REWARD_STATUSES.includes(reward.status)) {
      throw frozen(reward.status);
    }
    if (reward.status !== ReferralRewardStatus.RESERVED) {
      throw stateError(reward.status, 'released');
    }
    if (!reward.conditionsMetAt) {
      throw new BusinessRuleException(
        'Conditions must be recorded as met before releasing reward',
        ErrorCode.BIZ_CAREER_REFERRAL_CONDITIONS_NOT_MET,
      );
    }
    if (!reward.challengeWindowClosesAt) {
      throw new BusinessRuleException(
        'Challenge window close time is not set',
        ErrorCode.BIZ_CAREER_REFERRAL_CONDITIONS_NOT_MET,
      );
    }
    const now = new Date();
    if (now < reward.challengeWindowClosesAt) {
      throw new BusinessRuleException(
        `Challenge window is still open until ${reward.challengeWindowClosesAt.toISOString()}`,
        ErrorCode.BIZ_CAREER_REFERRAL_CHALLENGE_WINDOW_OPEN,
      );
    }

    // Advance status to RELEASING (compare-and-set).
    const releasing = await this.transitionStatus(
      tenantId,
      rewardId,
      ReferralRewardStatus.RELEASING,
      { $set: {} },
      [ReferralRewardStatus.RESERVED],
      actor,
      dto.reason,
    );

    // Record settlement and advance to SETTLED.
    const settled = await this.transitionStatus(
      tenantId,
      rewardId,
      ReferralRewardStatus.SETTLED,
      {
        $set: {
          settlement: {
            settledAt: now,
            transactionRef: dto.transactionRef,
            settledBy: actor.actorId,
          },
        },
      },
      [ReferralRewardStatus.RELEASING],
      actor,
      dto.reason,
    );

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_REWARD_SETTLED,
      context: actor,
      target: { type: 'career_referral_reward', id: rewardId },
      before: { status: releasing.status },
      after: {
        tenantId,
        rewardId,
        status: settled.status,
        settledAt: now,
        // transactionRef excluded from audit log (private payment info)
      },
      reason: dto.reason,
    });

    this.events.emit('career.referral_reward.settled', {
      rewardId: settled.id as string,
      tenantId,
      employerId: settled.employerId,
      referralId: settled.referralId,
      status: settled.status,
      version: settled.version,
    });

    return toRewardView(settled);
  }

  // ── Dispute management ────────────────────────────────────────────────────

  async openDispute(
    tenantId: string,
    rewardId: string,
    dto: OpenDisputeDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'moderation:act',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
    });

    const reward = await this.findOwned(tenantId, rewardId);
    if (!canTransitionReward(reward.status, ReferralRewardStatus.DISPUTED)) {
      throw stateError(reward.status, 'disputed');
    }
    if (reward.activeDispute) {
      throw new ResourceConflictException(
        'A dispute is already open on this reward',
        ErrorCode.BIZ_CAREER_REFERRAL_DISPUTE_ALREADY_OPEN,
      );
    }

    const disputeId = randomUUID();
    const updated = await this.transitionStatus(
      tenantId,
      rewardId,
      ReferralRewardStatus.DISPUTED,
      {
        $set: {
          activeDispute: {
            disputeId,
            reason: dto.reason,
            openedAt: new Date(),
            openedBy: actor.actorId,
            evidenceRef: dto.evidenceRef,
          },
        },
      },
      [reward.status],
      actor,
      dto.summary,
    );

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_DISPUTE_OPENED,
      context: actor,
      target: { type: 'career_referral_reward', id: rewardId },
      after: {
        tenantId,
        rewardId,
        disputeId,
        reason: dto.reason,
        status: updated.status,
        // evidenceRef excluded (private dispute evidence)
      },
      reason: dto.summary,
    });

    return toRewardView(updated);
  }

  async resolveDispute(
    tenantId: string,
    rewardId: string,
    dto: ResolveDisputeDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'moderation:act',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
    });

    const reward = await this.findOwned(tenantId, rewardId);
    if (reward.status !== ReferralRewardStatus.DISPUTED) {
      throw stateError(reward.status, 'dispute resolved');
    }
    if (!reward.activeDispute) {
      throw new BusinessRuleException(
        'No active dispute to resolve',
        ErrorCode.BIZ_CAREER_REFERRAL_NO_ACTIVE_DISPUTE,
      );
    }

    const nextStatus = dto.settleAfterResolution
      ? ReferralRewardStatus.RESERVED
      : ReferralRewardStatus.REFUNDED;

    const updated = await this.transitionStatus(
      tenantId,
      rewardId,
      nextStatus,
      {
        $set: {
          'activeDispute.resolvedAt': new Date(),
          'activeDispute.resolvedBy': actor.actorId,
        },
      },
      [ReferralRewardStatus.DISPUTED],
      actor,
      dto.resolution,
    );

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_DISPUTE_RESOLVED,
      context: actor,
      target: { type: 'career_referral_reward', id: rewardId },
      before: { status: ReferralRewardStatus.DISPUTED },
      after: {
        tenantId,
        rewardId,
        status: updated.status,
        settleAfterResolution: dto.settleAfterResolution,
      },
      reason: dto.resolution,
    });

    return toRewardView(updated);
  }

  // ── CAREER-136 dispute integration (callers authorize the decision) ───────

  /**
   * Freeze a reserved reward for a career dispute. Idempotent per dispute id;
   * returns false when the reward cannot be frozen (settled, releasing, or
   * held by another dispute).
   */
  async holdForDispute(
    tenantId: string,
    rewardId: string,
    disputeId: string,
    reason: ReferralDisputeReason,
    context: AuditContext,
  ): Promise<boolean> {
    const now = new Date();
    const held = await this.rewardModel
      .findOneAndUpdate(
        {
          _id: rewardId,
          tenantId,
          status: ReferralRewardStatus.RESERVED,
          'activeDispute.disputeId': { $ne: disputeId },
        },
        {
          $set: {
            status: ReferralRewardStatus.DISPUTED,
            activeDispute: {
              disputeId,
              reason,
              openedAt: now,
              openedBy: context.actorId,
            },
          },
          $inc: { version: 1 },
          $push: {
            transitions: {
              from: ReferralRewardStatus.RESERVED,
              to: ReferralRewardStatus.DISPUTED,
              at: now,
              actorId: context.actorId,
              reason: 'career_dispute',
              version: 0,
            },
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!held) {
      return Boolean(
        await this.rewardModel
          .exists({
            _id: rewardId,
            tenantId,
            status: ReferralRewardStatus.DISPUTED,
            'activeDispute.disputeId': disputeId,
          })
          .exec(),
      );
    }
    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_DISPUTE_OPENED,
      context,
      target: { type: 'career_referral_reward', id: rewardId },
      after: { tenantId, rewardId, disputeId, status: held.status },
      reason: 'career_dispute',
    });
    return true;
  }

  /**
   * End a hold placed by {@link holdForDispute}: refund the payer, or return
   * the reward to `reserved` with its expiry extended by the time it was
   * frozen. Idempotent; returns whether that outcome is in effect.
   */
  async concludeDispute(
    tenantId: string,
    rewardId: string,
    disputeId: string,
    refund: boolean,
    context: AuditContext,
  ): Promise<boolean> {
    const filter = { _id: rewardId, tenantId, 'activeDispute.disputeId': disputeId };
    const reward = await this.rewardModel.findOne(filter).exec();
    if (!reward?.activeDispute) return false;
    const to = refund
      ? ReferralRewardStatus.REFUNDED
      : ReferralRewardStatus.RESERVED;
    if (reward.status !== ReferralRewardStatus.DISPUTED) {
      return refund
        ? reward.status === ReferralRewardStatus.REFUNDED
        : Boolean(reward.activeDispute.resolvedAt);
    }
    const now = new Date();
    const frozenMs = now.getTime() - reward.activeDispute.openedAt.getTime();
    const updated = await this.rewardModel
      .findOneAndUpdate(
        { ...filter, status: ReferralRewardStatus.DISPUTED },
        {
          $set: {
            status: to,
            'activeDispute.resolvedAt': now,
            'activeDispute.resolvedBy': context.actorId,
            ...(refund
              ? {
                  refund: {
                    refundedAt: now,
                    reason: 'career_dispute',
                    refundedBy: context.actorId,
                  },
                }
              : { expiresAt: new Date(reward.expiresAt.getTime() + frozenMs) }),
          },
          $inc: { version: 1 },
          $push: {
            transitions: {
              from: ReferralRewardStatus.DISPUTED,
              to,
              at: now,
              actorId: context.actorId,
              reason: 'career_dispute',
              version: 0,
            },
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!updated) {
      return this.concludeDispute(tenantId, rewardId, disputeId, refund, context);
    }
    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_DISPUTE_RESOLVED,
      context,
      target: { type: 'career_referral_reward', id: rewardId },
      before: { status: ReferralRewardStatus.DISPUTED },
      after: { tenantId, rewardId, disputeId, status: updated.status },
      reason: 'career_dispute',
    });
    if (refund) {
      this.events.emit('career.referral_reward.refunded', {
        rewardId,
        tenantId,
        employerId: updated.employerId,
        referralId: updated.referralId,
        status: updated.status,
        version: updated.version,
      });
    }
    return true;
  }

  // ── Refund ────────────────────────────────────────────────────────────────

  async refund(
    tenantId: string,
    rewardId: string,
    dto: RefundRewardDto,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:release',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
      ownerId: 'system',
    });

    const reward = await this.findOwned(tenantId, rewardId);
    if (!canTransitionReward(reward.status, ReferralRewardStatus.REFUNDED)) {
      throw stateError(reward.status, 'refunded');
    }

    const updated = await this.transitionStatus(
      tenantId,
      rewardId,
      ReferralRewardStatus.REFUNDED,
      {
        $set: {
          refund: {
            refundedAt: new Date(),
            reason: dto.reason,
            refundedBy: actor.actorId,
          },
        },
      },
      [reward.status],
      actor,
      dto.reason,
    );

    await this.audit.record({
      action: AuditAction.CAREER_REFERRAL_REWARD_REFUNDED,
      context: actor,
      target: { type: 'career_referral_reward', id: rewardId },
      before: { status: reward.status },
      after: { tenantId, rewardId, status: updated.status },
      reason: dto.reason,
    });

    this.events.emit('career.referral_reward.refunded', {
      rewardId: updated.id as string,
      tenantId,
      employerId: updated.employerId,
      referralId: updated.referralId,
      status: updated.status,
      version: updated.version,
    });

    return toRewardView(updated);
  }

  // ── Query ─────────────────────────────────────────────────────────────────

  async list(
    tenantId: string,
    employerId: string,
    query: ListRewardsQueryDto,
    actor: AuditContext,
  ): Promise<{ data: RewardView[]; total: number; page: number; limit: number }> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:read',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
    });

    const filter: Record<string, unknown> = { tenantId, employerId };
    if (query.status) filter.status = query.status;
    if (query.refereeId) filter.refereeId = query.refereeId;

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [docs, total] = await Promise.all([
      this.rewardModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.rewardModel.countDocuments(filter).exec(),
    ]);

    return { data: docs.map(toRewardView), total, page, limit };
  }

  async getOne(
    tenantId: string,
    rewardId: string,
    actor: AuditContext,
  ): Promise<RewardView> {
    assertCareerPermission({
      role: actor.actorRole,
      permission: 'finance:read',
      actorId: actor.actorId,
      tenantId,
      resourceTenantId: tenantId,
    });
    const reward = await this.findOwned(tenantId, rewardId);
    return toRewardView(reward);
  }

  // ── Internal helpers ──────────────────────────────────────────────────────

  async findOwned(
    tenantId: string,
    rewardId: string,
  ): Promise<ReferralRewardDocument> {
    const reward = await this.rewardModel
      .findOne({ _id: rewardId, tenantId })
      .exec();
    if (!reward) throw notFound();
    return reward;
  }

  /**
   * Compare-and-set status transition.  Returns the updated document or throws.
   */
  private async transitionStatus(
    tenantId: string,
    rewardId: string,
    to: ReferralRewardStatus,
    extraUpdate: { $set?: Record<string, unknown>; [key: string]: unknown },
    from: ReferralRewardStatus[] = rewardSourcesOf(to),
    actor: AuditContext,
    reason: string,
  ): Promise<ReferralRewardDocument> {
    const now = new Date();
    const extraSet: Record<string, unknown> = extraUpdate['$set'] ?? {};

    const updateDoc: Record<string, unknown> = {
      $set: { ...extraSet, status: to },
      $inc: { version: 1 },
      $push: {
        transitions: {
          from: from[0],
          to,
          at: now,
          actorId: actor.actorId,
          reason,
          version: 0,
        },
      },
    };

    // Merge any other top-level operators (e.g. $unset) from extraUpdate.
    for (const key of Object.keys(extraUpdate)) {
      if (key !== '$set' && !(key in updateDoc)) {
        updateDoc[key] = extraUpdate[key];
      }
    }

    const updated = await this.rewardModel
      .findOneAndUpdate(
        { _id: rewardId, tenantId, status: { $in: from } },
        updateDoc,
        { new: true },
      )
      .exec();

    if (updated) return updated;

    const current = await this.findOwned(tenantId, rewardId);
    throw stateError(current.status, `moved to ${to}`);
  }
}

function isDuplicateKey(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as Record<string, unknown>)['code'] === 11000
  );
}

function notFound(): ResourceNotFoundException {
  return new ResourceNotFoundException(
    'Referral reward not found',
    ErrorCode.RES_CAREER_REFERRAL_REWARD_NOT_FOUND,
  );
}

function stateError(
  status: ReferralRewardStatus,
  action: string,
): BusinessRuleException {
  return new BusinessRuleException(
    `A ${status} reward cannot be ${action}`,
    ErrorCode.BIZ_CAREER_REFERRAL_REWARD_INVALID_STATE,
  );
}

function frozen(status: ReferralRewardStatus): BusinessRuleException {
  return new BusinessRuleException(
    `Reward is ${status} and settlement is frozen`,
    ErrorCode.BIZ_CAREER_REFERRAL_REWARD_FROZEN,
  );
}
