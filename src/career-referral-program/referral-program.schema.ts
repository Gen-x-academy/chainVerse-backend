import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { OrganizationRole } from '../common/enums/organization-role.enum';
import {
  DuplicateHandling,
  ProgramStatus,
  ReferralConflict,
  ReferrerAudience,
  RewardMilestone,
} from './referral-program.domain';

@Schema({ _id: false })
export class EligibleRole {
  @Prop({ required: true }) opportunityId!: string;
  @Prop({ required: true, min: 1 }) opportunityVersion!: number;
  @Prop({ required: true, maxlength: 160 }) title!: string;
}
const EligibleRoleSchema = SchemaFactory.createForClass(EligibleRole);

@Schema({ _id: false })
export class ReferrerRules {
  @Prop({ required: true, type: String, enum: Object.values(ReferrerAudience) })
  audience!: ReferrerAudience;
  @Prop({ required: true, min: 1, max: 50 }) maxOpenPerReferrer!: number;
}
const ReferrerRulesSchema = SchemaFactory.createForClass(ReferrerRules);

@Schema({ _id: false })
export class RewardConditions {
  @Prop({ required: true, type: String, enum: Object.values(RewardMilestone) })
  milestone!: RewardMilestone;
  @Prop({ required: true, min: 0, max: 365 }) retentionDays!: number;
  /** Integer minor units; 0 means the program offers no payment. */
  @Prop({ required: true, min: 0 }) amount!: number;
  @Prop({ type: String, default: null }) assetCode!: string | null;
}
const RewardConditionsSchema = SchemaFactory.createForClass(RewardConditions);

@Schema({ _id: false })
export class ProgramExclusions {
  @Prop({ type: [String], enum: Object.values(OrganizationRole), default: [] })
  organizationRoles!: OrganizationRole[];
  @Prop({ type: [String], enum: Object.values(ReferralConflict), default: [] })
  conflicts!: ReferralConflict[];
  @Prop({ required: true, min: 0, max: 730, default: 0 })
  candidateCooldownDays!: number;
}
const ProgramExclusionsSchema = SchemaFactory.createForClass(ProgramExclusions);

@Schema({ _id: false })
export class ProgramTerms {
  @Prop({ required: true, maxlength: 160 }) name!: string;
  @Prop({ required: true, maxlength: 5000 }) termsText!: string;
  @Prop({ type: [EligibleRoleSchema], required: true })
  eligibleRoles!: EligibleRole[];
  @Prop({ type: ReferrerRulesSchema, required: true })
  referrerRules!: ReferrerRules;
  @Prop({ required: true, min: 1, max: 365 }) attributionWindowDays!: number;
  @Prop({
    required: true,
    type: String,
    enum: Object.values(DuplicateHandling),
  })
  duplicateHandling!: DuplicateHandling;
  @Prop({ type: RewardConditionsSchema, required: true })
  reward!: RewardConditions;
  @Prop({ required: true, min: 1, max: 1000 }) maxReferrals!: number;
  @Prop({ type: ProgramExclusionsSchema, required: true })
  exclusions!: ProgramExclusions;
}
const ProgramTermsSchema = SchemaFactory.createForClass(ProgramTerms);

@Schema({ _id: false })
export class ProgramVersion {
  @Prop({ required: true, min: 1 }) version!: number;
  @Prop({ required: true }) digest!: string;
  @Prop({ type: ProgramTermsSchema, required: true }) terms!: ProgramTerms;
  @Prop({ type: Number, default: null })
  rewardProgrammeVersion!: number | null;
  /** Draft revision this was published from; makes publish retries safe. */
  @Prop({ required: true }) fromRevision!: number;
  @Prop({ required: true, type: Date }) publishedAt!: Date;
  @Prop({ required: true }) publishedBy!: string;
}
const ProgramVersionSchema = SchemaFactory.createForClass(ProgramVersion);

@Schema({ _id: false })
export class ProgramSlot {
  @Prop({ required: true }) referralId!: string;
  @Prop({ required: true, type: Date }) at!: Date;
}
const ProgramSlotSchema = SchemaFactory.createForClass(ProgramSlot);

export type ReferralProgramDocument = HydratedDocument<ReferralProgram>;

/**
 * Published versions are embedded and only ever appended, so publishing is one
 * atomic update and no code path can edit a version a referral is bound to.
 */
@Schema({ timestamps: true, collection: 'career_employer_referral_programs' })
export class ReferralProgram {
  @Prop({ required: true }) organizationId!: string;
  @Prop({
    required: true,
    type: String,
    enum: Object.values(ProgramStatus),
    default: ProgramStatus.DRAFT,
  })
  status!: ProgramStatus;
  @Prop({ required: true, default: 1 }) revision!: number;
  @Prop({ type: ProgramTermsSchema, required: true }) draft!: ProgramTerms;
  @Prop({ type: [ProgramVersionSchema], default: [] })
  versions!: ProgramVersion[];
  @Prop({ type: [ProgramSlotSchema], default: [], select: false })
  slots!: ProgramSlot[];
  @Prop({ required: true }) idempotencyKey!: string;
  @Prop({ required: true, select: false }) createFingerprint!: string;
  @Prop({ required: true }) createdBy!: string;
}

export const ReferralProgramSchema =
  SchemaFactory.createForClass(ReferralProgram);
ReferralProgramSchema.index(
  { organizationId: 1, idempotencyKey: 1 },
  { unique: true },
);
ReferralProgramSchema.index({ status: 1, _id: -1 });
ReferralProgramSchema.index({ 'slots.at': 1 });
