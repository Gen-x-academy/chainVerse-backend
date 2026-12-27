import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RewardRoundingMode } from '../domain/referral-reward-policy';

export type ReferralRewardProgrammeDocument =
  HydratedDocument<ReferralRewardProgramme>;

/**
 * Employer-configured reward programme.  One active programme per employer
 * per tenant.  Versioned immutably: each update inserts a new document and
 * marks the prior version inactive.
 */
@Schema({ timestamps: true, collection: 'career_referral_reward_programmes' })
export class ReferralRewardProgramme {
  /** Tenant (organization) that owns this programme. */
  @Prop({ required: true, index: true })
  tenantId!: string;

  /** Employer aggregate id (prefixed: `employer:<uuid>`). */
  @Prop({ required: true, index: true })
  employerId!: string;

  /** Asset code (e.g. 'USDC', 'XLM').  Must match the funded balance. */
  @Prop({ required: true })
  assetCode!: string;

  /** Asset issuer address (empty string for native assets like XLM). */
  @Prop({ required: true })
  assetIssuer!: string;

  /** Maximum reward per referral, integer minor units. */
  @Prop({ required: true, min: 1 })
  maxRewardAmount!: number;

  /** Platform fee rate in [0, 1).  Stored as a decimal. */
  @Prop({ required: true, min: 0, max: 0.9999 })
  feeRate!: number;

  /** Days after confirmed placement before retention condition is tested. */
  @Prop({ required: true, min: 0 })
  retentionDays!: number;

  /** Days after reservation before it expires if conditions never met. */
  @Prop({ required: true, min: 1 })
  expiryDays!: number;

  /** Hours after conditions met before the dispute window closes. */
  @Prop({ required: true, min: 0 })
  challengeWindowHours!: number;

  /** Rounding mode for fee and net-amount computation. */
  @Prop({
    required: true,
    type: String,
    enum: Object.values(RewardRoundingMode),
  })
  roundingMode!: RewardRoundingMode;

  /** Payer wallet / account address (never logged in public events). */
  @Prop({ required: true })
  payerRef!: string;

  /** Whether this is the currently active version. */
  @Prop({ default: true, index: true })
  isActive!: boolean;

  /** Monotonic version. */
  @Prop({ required: true, min: 1 })
  version!: number;

  /** User id of the staff member who created this version. */
  @Prop({ required: true })
  createdBy!: string;
}

export const ReferralRewardProgrammeSchema = SchemaFactory.createForClass(
  ReferralRewardProgramme,
);

ReferralRewardProgrammeSchema.index(
  { tenantId: 1, employerId: 1, version: 1 },
  { unique: true },
);
ReferralRewardProgrammeSchema.index(
  { tenantId: 1, employerId: 1, isActive: 1 },
);
