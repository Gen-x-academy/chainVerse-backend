import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MentorshipDisputeDocument = HydratedDocument<MentorshipDispute>;

export enum DisputeStatus {
  OPEN = 'OPEN',
  UNDER_REVIEW = 'UNDER_REVIEW',
  AWAITING_RESPONSE = 'AWAITING_RESPONSE',
  RESOLVED = 'RESOLVED',
  CLOSED = 'CLOSED',
}

export enum DisputeCategory {
  SESSION = 'SESSION',
  DELIVERABLE = 'DELIVERABLE',
  REFUND = 'REFUND',
  SETTLEMENT = 'SETTLEMENT',
}

export enum DisputeRemedy {
  DISMISS = 'DISMISS',
  REFUND = 'REFUND',
  PARTIAL_REFUND = 'PARTIAL_REFUND',
  RELEASE = 'RELEASE',
  CREDIT = 'CREDIT',
  REMATCH = 'REMATCH',
  WARNING = 'WARNING',
  ESCALATION = 'ESCALATION',
}

@Schema({ _id: false })
export class DisputeEvidence {
  @Prop({ required: true })
  kind!: string;

  @Prop({ required: true })
  reference!: string;

  @Prop()
  note?: string;
}

@Schema({ timestamps: true })
export class MentorshipDispute {
  @Prop({ required: true, index: true })
  openedBy!: string;

  @Prop({ required: true, index: true })
  respondentId!: string;

  @Prop({ required: true, index: true })
  engagementId!: string;

  @Prop({ required: true, enum: DisputeCategory })
  category!: DisputeCategory;

  @Prop({ required: true, maxlength: 2000 })
  claim!: string;

  @Prop({ maxlength: 2000 })
  response?: string;

  @Prop({ type: [Object], default: [] })
  evidence!: DisputeEvidence[];

  @Prop({ required: true, enum: DisputeStatus, default: DisputeStatus.OPEN })
  status!: DisputeStatus;

  @Prop({ required: true })
  responseDeadline!: Date;

  @Prop({ required: true, type: Number, min: 0 })
  heldAmount!: number;

  @Prop()
  remedy?: DisputeRemedy;

  @Prop({ type: Number, min: 0 })
  remedyAmount?: number;

  @Prop()
  resolutionReason?: string;

  @Prop()
  resolvedBy?: string;

  @Prop()
  resolvedAt?: Date;

  /** Idempotency key prevents duplicate dispute creation on retries. */
  @Prop({ required: true, unique: true })
  idempotencyKey!: string;

  @Prop({ type: Object, default: {} })
  audit!: Record<string, unknown>;
}

export const MentorshipDisputeSchema = SchemaFactory.createForClass(MentorshipDispute);
MentorshipDisputeSchema.index({ engagementId: 1, openedBy: 1, category: 1 });
