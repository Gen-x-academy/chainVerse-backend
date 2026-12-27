import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  ReferralRewardStatus,
  ReferralDisputeReason,
} from '../domain/referral-reward-state';

export type ReferralRewardDocument = HydratedDocument<ReferralReward>;

/**
 * A single referral reward reservation.  Created when a verified referral is
 * recorded.  Transitions are compare-and-set on `status` to prevent duplicate
 * settlement.
 *
 * Private fields (payerRef, recipientPayoutRef, payment details) are
 * persisted here but never emitted on public events or audit logs.
 */
@Schema({ timestamps: true, collection: 'career_referral_rewards' })
export class ReferralReward {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  employerId!: string;

  /** The referral that triggered this reward.  Opaque id. */
  @Prop({ required: true, index: true })
  referralId!: string;

  /** Placement aggregate id (prefixed: `placement:<uuid>`). */
  @Prop({ required: true })
  placementId!: string;

  /** Candidate aggregate id (prefixed: `candidate:<uuid>`). */
  @Prop({ required: true })
  candidateId!: string;

  /** Referee (referrer) user id — the person earning the reward. */
  @Prop({ required: true, index: true })
  refereeId!: string;

  /** Programme version that governs this reward. */
  @Prop({ required: true })
  programmeId!: string;

  assetCode!: string;
  assetIssuer!: string;

  /** Gross reward amount in minor units (≤ programme cap). */
  @Prop({ required: true, min: 1 })
  grossAmount!: number;

  /** Platform fee in minor units (computed at reservation time, deterministic). */
  @Prop({ required: true, min: 0 })
  feeAmount!: number;

  /** Net payout to referee in minor units. */
  @Prop({ required: true, min: 0 })
  netAmount!: number;

  @Prop({
    required: true,
    type: String,
    enum: Object.values(ReferralRewardStatus),
    index: true,
  })
  status!: ReferralRewardStatus;

  /** Idempotency key supplied by the caller on reservation. */
  @Prop({ sparse: true, unique: true })
  idempotencyKey?: string;

  /** Date at which the retention condition unlocks (derived from policy). */
  @Prop({ type: Date })
  retentionUnlocksAt!: Date;

  /** Date at which this reservation expires if conditions never met. */
  @Prop({ type: Date, index: true })
  expiresAt!: Date;

  /** Date at which the placement was confirmed (triggers retention clock). */
  @Prop({ type: Date })
  placementConfirmedAt?: Date;

  /** Date at which placement + retention conditions were met. */
  @Prop({ type: Date })
  conditionsMetAt?: Date;

  /** Date by which a dispute challenge can be filed after conditions met. */
  @Prop({ type: Date })
  challengeWindowClosesAt?: Date;

  /** Open dispute on this reward, if any. */
  @Prop({
    type: {
      disputeId: String,
      reason: { type: String, enum: Object.values(ReferralDisputeReason) },
      openedAt: Date,
      openedBy: String,
      resolvedAt: Date,
      resolvedBy: String,
      /** Opaque reference to dispute evidence — never inline content. */
      evidenceRef: String,
    },
    _id: false,
    default: null,
  })
  activeDispute!: {
    disputeId: string;
    reason: ReferralDisputeReason;
    openedAt: Date;
    openedBy: string;
    resolvedAt?: Date;
    resolvedBy?: string;
    evidenceRef?: string;
  } | null;

  /** Settlement details recorded when status transitions to `settled`. */
  @Prop({
    type: {
      settledAt: Date,
      transactionRef: String,
      settledBy: String,
    },
    _id: false,
    default: null,
  })
  settlement!: {
    settledAt: Date;
    /** Opaque payment-system reference — never a full transaction payload. */
    transactionRef: string;
    settledBy: string;
  } | null;

  /** Refund details recorded when status transitions to `refunded`. */
  @Prop({
    type: {
      refundedAt: Date,
      reason: String,
      refundedBy: String,
    },
    _id: false,
    default: null,
  })
  refund!: { refundedAt: Date; reason: string; refundedBy: string } | null;

  /** Optimistic-concurrency version.  +1 on every status change. */
  @Prop({ required: true, min: 1, default: 1 })
  version!: number;

  /** User or system actor that created the reservation. */
  @Prop({ required: true })
  createdBy!: string;

  /** Transition history — actor, reason, timestamps, version deltas. */
  @Prop({
    type: [
      {
        from: String,
        to: String,
        at: Date,
        actorId: String,
        reason: String,
        version: Number,
        idempotencyKey: String,
      },
    ],
    default: [],
    _id: false,
  })
  transitions!: Array<{
    from: ReferralRewardStatus;
    to: ReferralRewardStatus;
    at: Date;
    actorId: string;
    reason: string;
    version: number;
    idempotencyKey?: string;
  }>;
}

export const ReferralRewardSchema = SchemaFactory.createForClass(ReferralReward);

// Private financial fields — added via Prop but excluded from public projections.
ReferralRewardSchema.add({
  assetCode: { type: String, required: true },
  assetIssuer: { type: String, required: true },
  /** Payer account reference — private, never in public events. */
  payerRef: { type: String, required: true },
  /** Recipient payout address / account reference — private. */
  recipientPayoutRef: { type: String, default: null },
});

ReferralRewardSchema.index(
  { tenantId: 1, referralId: 1 },
  { unique: true },
);
ReferralRewardSchema.index({ tenantId: 1, employerId: 1, status: 1 });
ReferralRewardSchema.index({ tenantId: 1, refereeId: 1, status: 1 });
ReferralRewardSchema.index({ expiresAt: 1, status: 1 });
