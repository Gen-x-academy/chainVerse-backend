import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CareerProfileDocument = HydratedDocument<CareerProfile>;

export enum CareerProfileType {
  CANDIDATE = 'candidate',
  ALUMNI = 'alumni',
  RECRUITER = 'recruiter',
}

export enum CareerProfileStatus {
  DRAFT = 'draft',
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
  ARCHIVED = 'archived',
}

export enum OpportunitySeekingStatus {
  NOT_LOOKING = 'not_looking',
  OPEN = 'open',
  ACTIVELY_LOOKING = 'actively_looking',
}

export enum WorkMode {
  REMOTE = 'remote',
  HYBRID = 'hybrid',
  ONSITE = 'onsite',
}

@Schema({ _id: false })
export class CareerExperience {
  @Prop({ required: true, trim: true, maxlength: 120 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  organization!: string;

  @Prop({ trim: true, maxlength: 120 })
  location?: string;

  @Prop({ type: Date })
  startDate?: Date;

  @Prop({ type: Date })
  endDate?: Date;

  @Prop({ trim: true, maxlength: 2000 })
  summary?: string;
}
const CareerExperienceSchema = SchemaFactory.createForClass(CareerExperience);

@Schema({ _id: false })
export class CareerEducation {
  @Prop({ required: true, trim: true, maxlength: 160 })
  institution!: string;

  @Prop({ trim: true, maxlength: 160 })
  credential?: string;

  @Prop({ trim: true, maxlength: 160 })
  fieldOfStudy?: string;

  @Prop({ type: Date })
  completedAt?: Date;
}
const CareerEducationSchema = SchemaFactory.createForClass(CareerEducation);

@Schema({ _id: false })
export class CareerSkillRef {
  @Prop({ required: true, trim: true, maxlength: 120 })
  skillId!: string;

  @Prop({ trim: true, maxlength: 60 })
  proficiency?: string;

  @Prop({ type: [String], default: [] })
  evidenceRefs!: string[];
}
const CareerSkillRefSchema = SchemaFactory.createForClass(CareerSkillRef);

@Schema({ _id: false })
export class CareerLocationPolicy {
  @Prop({ trim: true, maxlength: 120 })
  country?: string;

  @Prop({ trim: true, maxlength: 120 })
  city?: string;

  @Prop({ default: false })
  willingToRelocate!: boolean;

  @Prop({ type: [String], enum: WorkMode, default: [] })
  workModes!: WorkMode[];
}
const CareerLocationPolicySchema = SchemaFactory.createForClass(CareerLocationPolicy);

@Schema({ _id: false })
export class CareerPrivacyControls {
  @Prop({ default: false })
  showEmail!: boolean;

  @Prop({ default: false })
  showLocation!: boolean;

  @Prop({ default: true })
  showExperience!: boolean;

  @Prop({ default: true })
  showEducation!: boolean;

  @Prop({ default: true })
  showSkills!: boolean;

  @Prop({ default: false })
  showPortfolio!: boolean;

  @Prop({ default: true })
  showAvailability!: boolean;
}
const CareerPrivacyControlsSchema = SchemaFactory.createForClass(CareerPrivacyControls);

@Schema({ timestamps: true, collection: 'career_profiles' })
export class CareerProfile {
  @Prop({ required: true, enum: CareerProfileType, index: true })
  profileType!: CareerProfileType;

  @Prop({ required: true, index: true })
  userId!: string;

  /** Tenant boundary for employer/recruiter-linked profiles. Null for personal profiles. */
  @Prop({ type: String, default: null, index: true })
  organizationId!: string | null;

  @Prop({ required: true, enum: CareerProfileStatus, default: CareerProfileStatus.DRAFT, index: true })
  status!: CareerProfileStatus;

  @Prop({ required: true, default: 1 })
  version!: number;

  @Prop({ trim: true, maxlength: 160 })
  headline?: string;

  @Prop({ trim: true, maxlength: 4000 })
  bio?: string;

  @Prop({ type: [String], default: [] })
  goals!: string[];

  @Prop({ type: [CareerSkillRefSchema], default: [] })
  skills!: CareerSkillRef[];

  @Prop({ type: [CareerExperienceSchema], default: [] })
  experience!: CareerExperience[];

  @Prop({ type: [CareerEducationSchema], default: [] })
  education!: CareerEducation[];

  @Prop({ type: [String], default: [] })
  languages!: string[];

  @Prop({ type: [String], default: [] })
  portfolioLinks!: string[];

  @Prop({ type: CareerLocationPolicySchema, default: () => ({}) })
  locationPolicy!: CareerLocationPolicy;

  @Prop({ enum: OpportunitySeekingStatus, default: OpportunitySeekingStatus.NOT_LOOKING })
  opportunitySeekingStatus!: OpportunitySeekingStatus;

  @Prop({ trim: true, maxlength: 120 })
  availability?: string;

  @Prop({ type: CareerPrivacyControlsSchema, default: () => ({}) })
  privacyControls!: CareerPrivacyControls;

  // Alumni-specific
  @Prop({ type: Date })
  graduationDate?: Date;

  @Prop({ type: [String], default: [] })
  verifiedAchievements!: string[];

  @Prop({ default: false })
  mentoringAvailable!: boolean;

  @Prop({ trim: true, maxlength: 160 })
  employerAffiliation?: string;

  @Prop({ default: false })
  alumniDirectoryVisible!: boolean;

  // Recruiter-specific
  @Prop({ trim: true, maxlength: 160 })
  recruiterRoleTitle?: string;

  @Prop({ type: [String], default: [] })
  hiringScopes!: string[];

  @Prop({ trim: true, maxlength: 300 })
  contactPolicy?: string;

  @Prop({ type: [String], default: [] })
  delegatedToUserIds!: string[];

  @Prop({ type: Date })
  tenureStartedAt?: Date;

  @Prop({ type: Date })
  tenureEndedAt?: Date;

  @Prop({ default: false })
  employerMembershipVerified!: boolean;

  @Prop({ default: true })
  publicRecruiterProfile!: boolean;

  // Lifecycle/audit metadata (no sensitive payloads)
  @Prop({ type: String, default: null })
  lastStatusReason!: string | null;

  @Prop({ type: String, default: null })
  lastStatusChangedBy!: string | null;

  @Prop({ type: Date, default: null })
  lastStatusChangedAt!: Date | null;

  @Prop({ type: Date, default: null })
  archivedAt!: Date | null;
}

export const CareerProfileSchema = SchemaFactory.createForClass(CareerProfile);
CareerProfileSchema.index({ userId: 1, profileType: 1, organizationId: 1 }, { unique: true });
CareerProfileSchema.index({ organizationId: 1, profileType: 1, status: 1 });
CareerProfileSchema.index({ status: 1, updatedAt: -1 });
