import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CareerVerificationDocument = HydratedDocument<CareerVerification>;

export enum VerificationSubjectType { CANDIDATE = 'candidate', EMPLOYER = 'employer' }
export enum VerificationStatus { PENDING = 'pending', VERIFIED = 'verified', REJECTED = 'rejected', EXPIRED = 'expired', SUSPENDED = 'suspended' }

@Schema({ timestamps: true, collection: 'career_verifications' })
export class CareerVerification {
  @Prop({ required: true, enum: VerificationSubjectType, index: true }) subjectType!: VerificationSubjectType;
  @Prop({ required: true, index: true }) subjectId!: string; // userId for candidate, organizationId for employer
  @Prop({ type: String, default: null, index: true }) tenantId!: string | null; // org for employer, null for candidate
  @Prop({ required: true, enum: VerificationStatus, default: VerificationStatus.PENDING, index: true }) status!: VerificationStatus;
  @Prop({ default: 1 }) version!: number;
  @Prop({ trim: true, maxlength: 120 }) providerRef?: string; // external provider reference only
  @Prop({ trim: true, maxlength: 120 }) policyCode?: string;
  @Prop({ trim: true, maxlength: 500 }) reason?: string;
  @Prop({ type: Date, default: null }) submittedAt!: Date | null;
  @Prop({ type: Date, default: null }) reviewedAt!: Date | null;
  @Prop({ type: String, default: null }) reviewedBy!: string | null;
  @Prop({ type: Date, default: null }) expiresAt!: Date | null;
  @Prop({ default: false }) consentRecorded!: boolean;
  @Prop({ type: Date, default: null }) consentAt!: Date | null;
  @Prop({ type: [String], default: [] }) evidenceRefs!: string[]; // IDs/refs only, never raw docs
}

export const CareerVerificationSchema = SchemaFactory.createForClass(CareerVerification);
CareerVerificationSchema.index({ subjectType: 1, subjectId: 1, tenantId: 1 }, { unique: true });
