import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ProfessionalReference,
  type ProfessionalReferenceDocument,
} from '../career/schemas/professional-reference.schema';
import { ProfessionalReferenceService } from '../career/services/professional-reference.service';
import { ReferralDisputeReason } from '../career-referral/domain/referral-reward-state';
import {
  ReferralReward,
  type ReferralRewardDocument,
} from '../career-referral/schemas/referral-reward.schema';
import { ReferralRewardService } from '../career-referral/services/referral-reward.service';
import type { AuditContext } from '../common/audit/audit-context';
import {
  DisputeCategory,
  DisputeRemedy,
  DisputeSubjectType,
  PartyRole,
} from './career-dispute.domain';
import type { CareerDispute, RemedyResult } from './career-dispute.schema';

const C = DisputeCategory;
type DisputeRef = Pick<
  CareerDispute,
  'subjectId' | 'organizationId' | 'category'
> & { id: string };

export interface DisputeSubject {
  organizationId: string | null;
  parties: Partial<Record<PartyRole, string>>;
}

/**
 * Boundary to whatever is being disputed. Every write must be idempotent for
 * a dispute id, because the job repeats it after a crash.
 */
export interface DisputeSubjectAdapter {
  readonly remedies: readonly DisputeRemedy[];
  /** Whether filing freezes the item until the dispute concludes. */
  readonly freezes: boolean;
  categoriesFor(role: PartyRole): readonly DisputeCategory[];
  load(subjectId: string): Promise<DisputeSubject | null>;
  hold(dispute: DisputeRef, context: AuditContext): Promise<boolean>;
  /** Apply the remedies (none if dismissed or withdrawn) and end any hold. */
  conclude(
    dispute: DisputeRef,
    remedies: readonly DisputeRemedy[],
    context: AuditContext,
  ): Promise<RemedyResult[]>;
}

@Injectable()
export class ReferenceDisputeAdapter implements DisputeSubjectAdapter {
  readonly remedies = [
    DisputeRemedy.RECORD_CORRECTION,
    DisputeRemedy.CANCEL_REFERENCE,
  ];
  readonly freezes = false;

  constructor(
    @InjectModel(ProfessionalReference.name)
    private readonly references: Model<ProfessionalReferenceDocument>,
    private readonly service: ProfessionalReferenceService,
  ) {}

  categoriesFor(role: PartyRole): readonly DisputeCategory[] {
    const shared = [C.CORRECTION, C.DUPLICATE, C.FRAUD];
    return role === PartyRole.CANDIDATE
      ? [...shared, C.ELIGIBILITY, C.RETALIATION]
      : role === PartyRole.REFEREE
        ? [...shared, C.AUTHORSHIP, C.RELATIONSHIP, C.RETALIATION]
        : [...shared, C.AUTHORSHIP, C.RELATIONSHIP];
  }

  async load(subjectId: string): Promise<DisputeSubject | null> {
    const doc = await this.references
      .findById(subjectId)
      .select('+recipientFingerprint')
      .exec();
    if (!doc) return null;
    return {
      organizationId: doc.employerOrganizationId,
      parties: {
        [PartyRole.CANDIDATE]: `user:${doc.candidateId}`,
        [PartyRole.REFEREE]: `referee:${doc.recipientFingerprint}`,
        ...(doc.employerOrganizationId
          ? { [PartyRole.EMPLOYER]: `org:${doc.employerOrganizationId}` }
          : {}),
      },
    };
  }

  hold(): Promise<boolean> {
    return Promise.resolve(false);
  }

  async conclude(
    dispute: DisputeRef,
    remedies: readonly DisputeRemedy[],
    context: AuditContext,
  ): Promise<RemedyResult[]> {
    const results: RemedyResult[] = [];
    for (const remedy of remedies) {
      results.push({
        remedy,
        applied:
          remedy !== DisputeRemedy.CANCEL_REFERENCE ||
          (await this.service.cancelForDispute(dispute.subjectId, context)),
      });
    }
    return results;
  }
}

@Injectable()
export class RewardDisputeAdapter implements DisputeSubjectAdapter {
  readonly remedies = [
    DisputeRemedy.RECORD_CORRECTION,
    DisputeRemedy.RELEASE_REWARD,
    DisputeRemedy.REFUND_REWARD,
  ];
  readonly freezes = true;

  constructor(
    @InjectModel(ReferralReward.name)
    private readonly rewards: Model<ReferralRewardDocument>,
    private readonly service: ReferralRewardService,
  ) {}

  categoriesFor(): readonly DisputeCategory[] {
    return [
      C.CORRECTION,
      C.ATTRIBUTION,
      C.DUPLICATE,
      C.FRAUD,
      C.ELIGIBILITY,
      C.PAYMENT,
      C.RETALIATION,
    ];
  }

  async load(subjectId: string): Promise<DisputeSubject | null> {
    const doc = await this.rewards.findById(subjectId).exec();
    if (!doc) return null;
    return {
      organizationId: doc.tenantId,
      parties: {
        // Bounded-context ids may carry a `candidate:` prefix.
        [PartyRole.CANDIDATE]: `user:${doc.candidateId.replace(/^candidate:/, '')}`,
        [PartyRole.REFERRER]: `user:${doc.refereeId}`,
        [PartyRole.EMPLOYER]: `org:${doc.tenantId}`,
      },
    };
  }

  hold(dispute: DisputeRef, context: AuditContext): Promise<boolean> {
    return this.service.holdForDispute(
      dispute.organizationId ?? '',
      dispute.subjectId,
      dispute.id,
      dispute.category === C.FRAUD
        ? ReferralDisputeReason.FRAUD_SUSPECTED
        : dispute.category === C.ATTRIBUTION || dispute.category === C.DUPLICATE
          ? ReferralDisputeReason.ATTRIBUTION_CONTESTED
          : ReferralDisputeReason.PLACEMENT_DISPUTED,
      context,
    );
  }

  async conclude(
    dispute: DisputeRef,
    remedies: readonly DisputeRemedy[],
    context: AuditContext,
  ): Promise<RemedyResult[]> {
    const inEffect = await this.service.concludeDispute(
      dispute.organizationId ?? '',
      dispute.subjectId,
      dispute.id,
      remedies.includes(DisputeRemedy.REFUND_REWARD),
      context,
    );
    return remedies.map((remedy) => ({
      remedy,
      applied: remedy === DisputeRemedy.RECORD_CORRECTION || inEffect,
    }));
  }
}

@Injectable()
export class DisputeSubjects {
  private readonly adapters: Record<DisputeSubjectType, DisputeSubjectAdapter>;

  constructor(
    reference: ReferenceDisputeAdapter,
    reward: RewardDisputeAdapter,
  ) {
    this.adapters = {
      [DisputeSubjectType.REFERENCE]: reference,
      [DisputeSubjectType.REWARD]: reward,
    };
  }

  for(type: DisputeSubjectType): DisputeSubjectAdapter {
    return this.adapters[type];
  }
}
