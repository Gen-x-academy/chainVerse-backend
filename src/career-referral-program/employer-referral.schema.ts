import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  ReferralConflict,
  ReferralReason,
  ReferralStatus,
} from './referral-program.domain';

export type ReferralActorType =
  | 'referrer'
  | 'candidate'
  | 'employer'
  | 'moderator'
  | 'system';

@Schema({ _id: false })
export class ReferralHistoryEntry {
  @Prop({ required: true }) revision!: number;
  @Prop({ type: String, default: null }) from!: ReferralStatus | null;
  @Prop({ required: true, type: String }) to!: ReferralStatus;
  @Prop({ required: true, type: String }) actorType!: ReferralActorType;
  @Prop({ type: String, default: null }) reason!: ReferralReason | null;
  @Prop({ required: true, type: Date }) at!: Date;
}
const ReferralHistoryEntrySchema =
  SchemaFactory.createForClass(ReferralHistoryEntry);

export type EmployerReferralDocument = HydratedDocument<EmployerReferral>;

@Schema({ timestamps: true, collection: 'career_employer_referrals' })
export class EmployerReferral {
  @Prop({ required: true, immutable: true }) organizationId!: string;
  // Binding: which published terms and which role version were agreed to.
  @Prop({ required: true, immutable: true }) programId!: string;
  @Prop({ required: true, immutable: true }) programVersion!: number;
  @Prop({ required: true, immutable: true }) programDigest!: string;
  @Prop({ required: true, immutable: true }) opportunityId!: string;
  @Prop({ required: true, immutable: true }) opportunityVersion!: number;

  @Prop({ required: true, immutable: true }) referrerId!: string;
  @Prop({ type: [String], enum: Object.values(ReferralConflict), default: [] })
  disclosedConflicts!: ReferralConflict[];
  @Prop({ required: true }) idempotencyKey!: string;
  @Prop({ required: true, type: Date }) inviteExpiresAt!: Date;

  @Prop({ type: String, default: null }) candidateId!: string | null;
  @Prop({ type: String, default: null }) consentVersion!: string | null;
  @Prop({ type: Date, default: null }) acceptedAt!: Date | null;
  @Prop({ type: Date, default: null }) attributionExpiresAt!: Date | null;
  @Prop({ required: true, default: false }) disclosedToEmployer!: boolean;
  @Prop({ type: Date, default: null }) disclosureChangedAt!: Date | null;

  @Prop({ type: Date, default: null }) attributedAt!: Date | null;
  @Prop({ type: String, default: null }) placementId!: string | null;

  @Prop({
    required: true,
    type: String,
    enum: Object.values(ReferralStatus),
    default: ReferralStatus.INVITED,
  })
  status!: ReferralStatus;
  @Prop({ required: true, default: 1 }) revision!: number;
  @Prop({ required: true, default: 0 }) publishedRevision!: number;
  @Prop({ type: [ReferralHistoryEntrySchema], default: [] })
  history!: ReferralHistoryEntry[];

  // Uniqueness claims. Absent (never null) once released: the indexes are sparse.
  @Prop({ type: String }) candidateClaim?: string;
  @Prop({ type: String }) placementClaim?: string;
  @Prop({ type: String }) referrerSlot?: string;
}

export const EmployerReferralSchema =
  SchemaFactory.createForClass(EmployerReferral);
for (const field of ['candidateClaim', 'placementClaim', 'referrerSlot']) {
  EmployerReferralSchema.index({ [field]: 1 }, { unique: true, sparse: true });
}
EmployerReferralSchema.index(
  { programId: 1, referrerId: 1, idempotencyKey: 1 },
  { unique: true },
);
EmployerReferralSchema.index({ organizationId: 1, _id: -1 });
EmployerReferralSchema.index({ referrerId: 1, _id: -1 });
EmployerReferralSchema.index({ candidateId: 1, _id: -1 });
EmployerReferralSchema.index({ status: 1, inviteExpiresAt: 1 });
EmployerReferralSchema.index({ status: 1, attributionExpiresAt: 1 });
