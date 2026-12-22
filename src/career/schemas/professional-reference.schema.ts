import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ProfessionalReferenceDocument =
  HydratedDocument<ProfessionalReference>;

export enum ProfessionalReferenceStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  DECLINED = 'declined',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

export enum ProfessionalReferencePurposeType {
  OPPORTUNITY = 'opportunity',
  CAREER = 'career',
}

export enum ProfessionalReferenceChannel {
  EMAIL = 'email',
  PHONE = 'phone',
}

@Schema({ timestamps: true, collection: 'career_professional_references' })
export class ProfessionalReference {
  @Prop({ required: true, index: true })
  candidateId!: string;

  @Prop({ type: String, default: null, index: true })
  employerOrganizationId!: string | null;

  @Prop({ type: String, default: null, index: true })
  opportunityId!: string | null;

  @Prop({
    required: true,
    enum: ProfessionalReferencePurposeType,
  })
  purposeType!: ProfessionalReferencePurposeType;

  @Prop({ required: true, trim: true, maxlength: 500 })
  disclosurePurpose!: string;

  @Prop({
    type: [String],
    required: true,
    validate: {
      validator: (claims: string[]) =>
        claims.length >= 1 &&
        claims.length <= 10 &&
        claims.every((claim) => claim.length > 0 && claim.length <= 120),
      message: 'requestedClaims must contain between 1 and 10 bounded claims',
    },
  })
  requestedClaims!: string[];

  @Prop({ required: true, enum: ProfessionalReferenceChannel })
  channel!: ProfessionalReferenceChannel;

  /** AES-256-GCM ciphertext; never included in API, audit, or delivery logs. */
  @Prop({ required: true, select: false })
  encryptedContact!: string;

  /** HMACs are used only for idempotency and are not reversible contact data. */
  @Prop({ required: true, select: false })
  activeDedupeKey!: string;

  @Prop({ required: true, select: false })
  recipientFingerprint!: string;

  @Prop({ required: true, select: false })
  requestFingerprint!: string;

  @Prop({ required: true })
  consentVersion!: string;

  @Prop({ required: true, type: Date })
  candidateConsentAt!: Date;

  @Prop({
    required: true,
    enum: ProfessionalReferenceStatus,
    default: ProfessionalReferenceStatus.PENDING,
    index: true,
  })
  status!: ProfessionalReferenceStatus;

  @Prop({ required: true, type: Date, index: true })
  expiresAt!: Date;

  @Prop({ type: Date, default: null })
  respondedAt!: Date | null;

  @Prop({ type: Date, default: null })
  initialDeliveryAt!: Date | null;

  @Prop({ type: Date, default: null })
  nextDeliveryAt!: Date | null;

  @Prop({ type: Date, default: null })
  nextReminderAt!: Date | null;

  @Prop({ type: Date, default: null })
  deliveryLeaseUntil!: Date | null;

  @Prop({ type: Number, default: 0 })
  deliveryAttempts!: number;

  @Prop({ type: Number, default: 0 })
  remindersSent!: number;

  @Prop({ type: String, default: null })
  lastDeliveryErrorCode!: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ProfessionalReferenceSchema =
  SchemaFactory.createForClass(ProfessionalReference);

ProfessionalReferenceSchema.index(
  { activeDedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { activeDedupeKey: { $type: 'string' } },
  },
);
ProfessionalReferenceSchema.index({ status: 1, expiresAt: 1 });
ProfessionalReferenceSchema.index({
  status: 1,
  nextDeliveryAt: 1,
  deliveryLeaseUntil: 1,
});
