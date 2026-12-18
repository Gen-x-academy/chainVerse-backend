import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export enum MentorshipCredentialStatus {
  ACTIVE = 'active',
  REVOKED = 'revoked',
  SUPERSEDED = 'superseded',
}

export enum MentorshipCredentialAction {
  ISSUED = 'issued',
  REVOKED = 'revoked',
  SUPERSEDED = 'superseded',
}

export enum MentorshipCredentialReason {
  ISSUED_IN_ERROR = 'issued_in_error',
  FRAUDULENT_CREDENTIAL = 'fraudulent_credential',
  INACCURATE_INFORMATION = 'inaccurate_information',
  INCORRECT_SUBJECT = 'incorrect_subject',
  ISSUER_REQUEST = 'issuer_request',
  OTHER = 'other',
}

@Schema({ timestamps: true, collection: 'mentorship_credentials' })
export class MentorshipCredential {
  @Prop({ required: true, index: true, maxlength: 128 })
  subjectId!: string;

  @Prop({ required: true, index: true, maxlength: 128 })
  issuerId!: string;

  @Prop({ required: true, trim: true, maxlength: 100 })
  credentialType!: string;

  @Prop({ required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ type: String, default: null, maxlength: 1000 })
  description!: string | null;

  @Prop({ type: String, default: null, maxlength: 128 })
  externalCredentialId!: string | null;

  @Prop({ type: Date, required: true })
  issuedAt!: Date;

  @Prop({ type: Date, default: null })
  expiresAt!: Date | null;

  @Prop({
    enum: MentorshipCredentialStatus,
    default: MentorshipCredentialStatus.ACTIVE,
    index: true,
  })
  status!: MentorshipCredentialStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId })
  supersedes?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  supersededBy!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  statusChangedAt!: Date | null;

  @Prop({ type: String, enum: MentorshipCredentialReason, default: null })
  revocationReason!: MentorshipCredentialReason | null;

  @Prop({ type: String, default: null, maxlength: 500 })
  revocationDetails!: string | null;

  @Prop({ required: true, maxlength: 128 })
  creationIdempotencyKey!: string;

  @Prop({ required: true })
  creationRequestHash!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type MentorshipCredentialDocument =
  HydratedDocument<MentorshipCredential>;
export const MentorshipCredentialSchema = SchemaFactory.createForClass(
  MentorshipCredential,
);
MentorshipCredentialSchema.index(
  { issuerId: 1, creationIdempotencyKey: 1 },
  { unique: true },
);
MentorshipCredentialSchema.index(
  { supersedes: 1 },
  { unique: true, sparse: true },
);

@Schema({ timestamps: true, collection: 'mentorship_credential_issuers' })
export class MentorshipCredentialIssuer {
  @Prop({ required: true, unique: true, index: true, maxlength: 128 })
  issuerId!: string;

  @Prop({ required: true, default: true, index: true })
  active!: boolean;

  @Prop({ required: true, default: 0 })
  authorizationVersion!: number;

  @Prop({ required: true, maxlength: 128 })
  registeredBy!: string;

  @Prop({ type: String, default: null, maxlength: 128 })
  updatedBy!: string | null;

  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export type MentorshipCredentialIssuerDocument =
  HydratedDocument<MentorshipCredentialIssuer>;
export const MentorshipCredentialIssuerSchema = SchemaFactory.createForClass(
  MentorshipCredentialIssuer,
);

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'mentorship_credential_history',
})
export class MentorshipCredentialHistory {
  @Prop({ required: true, index: true })
  credentialId!: Types.ObjectId;

  @Prop({ required: true, index: true, maxlength: 128 })
  issuerId!: string;

  @Prop({ required: true, maxlength: 128 })
  actorId!: string;

  @Prop({ required: true, enum: MentorshipCredentialAction })
  action!: MentorshipCredentialAction;

  @Prop({ type: String, enum: MentorshipCredentialReason, default: null })
  reason!: MentorshipCredentialReason | null;

  @Prop({ type: String, default: null, maxlength: 500 })
  reasonDetails!: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  replacementCredentialId!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  resultCredentialId!: Types.ObjectId;

  @Prop({ required: true, maxlength: 128 })
  idempotencyKey!: string;

  @Prop({ required: true })
  requestHash!: string;

  createdAt?: Date;
}

export type MentorshipCredentialHistoryDocument =
  HydratedDocument<MentorshipCredentialHistory>;
export const MentorshipCredentialHistorySchema = SchemaFactory.createForClass(
  MentorshipCredentialHistory,
);
MentorshipCredentialHistorySchema.index(
  { issuerId: 1, idempotencyKey: 1 },
  { unique: true },
);
MentorshipCredentialHistorySchema.index({ credentialId: 1, createdAt: 1 });
MentorshipCredentialHistorySchema.index({
  replacementCredentialId: 1,
  createdAt: 1,
});
