import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type EmployerProfileDocument = HydratedDocument<EmployerProfile>;

export enum EmployerProfileStatus {
  DRAFT = 'draft',
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
  BLOCKED = 'blocked',
  ARCHIVED = 'archived',
}

export enum VerificationBadgeType {
  DOMAIN = 'domain',
  IDENTITY = 'identity',
  PAYMENT = 'payment',
  RESPONSE = 'response',
  POLICY = 'policy',
}

export enum VerificationBadgeStatus {
  PENDING = 'pending',
  VERIFIED = 'verified',
  REJECTED = 'rejected',
  EXPIRED = 'expired',
}

@Schema({ _id: false })
export class EmployerLocation {
  @Prop({ trim: true, maxlength: 120 }) city?: string;
  @Prop({ trim: true, maxlength: 120 }) country?: string;
  @Prop({ trim: true, maxlength: 40 }) mode?: string; // remote/hybrid/onsite
}
const EmployerLocationSchema = SchemaFactory.createForClass(EmployerLocation);

@Schema({ _id: false })
export class EmployerVerificationBadge {
  @Prop({ required: true, enum: VerificationBadgeType }) type!: VerificationBadgeType;
  @Prop({ required: true, enum: VerificationBadgeStatus, default: VerificationBadgeStatus.PENDING })
  status!: VerificationBadgeStatus;
  @Prop({ trim: true, maxlength: 120 }) issuer?: string;
  @Prop({ trim: true, maxlength: 500 }) evidenceRef?: string; // reference/id only; never raw docs
  @Prop({ trim: true, maxlength: 500 }) note?: string;
  @Prop({ type: Date, default: null }) verifiedAt?: Date | null;
  @Prop({ type: Date, default: null }) expiresAt?: Date | null;
}
const EmployerVerificationBadgeSchema = SchemaFactory.createForClass(EmployerVerificationBadge);

@Schema({ timestamps: true, collection: 'career_employer_profiles' })
export class EmployerProfile {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, trim: true, maxlength: 160 }) name!: string;
  @Prop({ trim: true, maxlength: 300 }) mission?: string;
  @Prop({ trim: true, maxlength: 120 }) industry?: string;
  @Prop({ trim: true, maxlength: 60 }) sizeBand?: string;
  @Prop({ type: [String], default: [] }) workModes!: string[];
  @Prop({ type: [String], default: [] }) benefits!: string[];
  @Prop({ type: [EmployerLocationSchema], default: [] }) locations!: EmployerLocation[];
  @Prop({ type: [String], default: [] }) activeOpportunityIds!: string[]; // references only
  @Prop({ type: [EmployerVerificationBadgeSchema], default: [] }) verificationBadges!: EmployerVerificationBadge[];
  @Prop({ trim: true, maxlength: 120 }) contactEmail?: string; // public contact only
  @Prop({ trim: true, maxlength: 200 }) website?: string;
  @Prop({ required: true, enum: EmployerProfileStatus, default: EmployerProfileStatus.DRAFT, index: true })
  status!: EmployerProfileStatus;
  @Prop({ default: 1 }) version!: number;
  @Prop({ type: String, default: null }) lastStatusReason!: string | null;
  @Prop({ type: String, default: null }) lastStatusChangedBy!: string | null;
  @Prop({ type: Date, default: null }) lastStatusChangedAt!: Date | null;
  @Prop({ type: String, default: null }) suspensionReason!: string | null;
  @Prop({ type: Date, default: null }) suspendedAt!: Date | null;
  @Prop({ type: Date, default: null }) suspendedUntil!: Date | null;
}

export const EmployerProfileSchema = SchemaFactory.createForClass(EmployerProfile);
EmployerProfileSchema.index({ organizationId: 1 }, { unique: true });
EmployerProfileSchema.index({ status: 1, updatedAt: -1 });
