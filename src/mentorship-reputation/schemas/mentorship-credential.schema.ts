import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MentorshipCredentialDocument = HydratedDocument<MentorshipCredential>;

export enum MentorshipCredentialStatus {
  ACTIVE = 'ACTIVE',
  REVOKED = 'REVOKED',
}

@Schema({ timestamps: true })
export class MentorshipCredential {
  @Prop({ required: true, index: true })
  mentorId!: string;

  @Prop({ required: true, index: true })
  menteeId!: string;

  @Prop({ required: true, index: true })
  engagementId!: string;

  @Prop({ required: true })
  program!: string;

  @Prop({ required: true })
  outcome!: string;

  @Prop({ required: true })
  issuedAt!: Date;

  @Prop({ required: true, enum: MentorshipCredentialStatus, default: MentorshipCredentialStatus.ACTIVE })
  status!: MentorshipCredentialStatus;

  @Prop()
  revokedAt?: Date;

  @Prop()
  revocationReason?: string;

  /** Idempotency key derived from engagement+recipient+program to prevent duplicates. */
  @Prop({ required: true, unique: true })
  issuanceKey!: string;

  @Prop({ type: Object, default: {} })
  audit!: Record<string, unknown>;
}

export const MentorshipCredentialSchema = SchemaFactory.createForClass(MentorshipCredential);
MentorshipCredentialSchema.index({ engagementId: 1, menteeId: 1, program: 1 });
