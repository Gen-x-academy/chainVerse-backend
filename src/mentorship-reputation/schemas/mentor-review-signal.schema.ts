import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MentorReviewSignalDocument = HydratedDocument<MentorReviewSignal>;

export enum ReviewSignalType {
  RECIPROCAL = 'RECIPROCAL',
  BURST = 'BURST',
  DUPLICATE = 'DUPLICATE',
  COERCED = 'COERCED',
  ANOMALOUS = 'ANOMALOUS',
}

export enum ReviewSignalStatus {
  OPEN = 'OPEN',
  CLEARED = 'CLEARED',
  CONFIRMED = 'CONFIRMED',
}

@Schema({ timestamps: true })
export class MentorReviewSignal {
  @Prop({ required: true, index: true })
  mentorId!: string;

  @Prop({ required: true, index: true })
  reviewId!: string;

  @Prop({ required: true, enum: ReviewSignalType })
  signalType!: ReviewSignalType;

  @Prop({ required: true, enum: ReviewSignalStatus, default: ReviewSignalStatus.OPEN })
  status!: ReviewSignalStatus;

  /** Privacy-limited, explainable summary. Raw review content must never be stored here. */
  @Prop({ required: true, maxlength: 500 })
  explanation!: string;

  @Prop({ type: Number, min: 0, max: 100, default: 0 })
  confidenceScore!: number;

  @Prop()
  policyAction?: string;

  @Prop()
  resolvedBy?: string;

  @Prop()
  resolvedAt?: Date;

  @Prop({ type: Object, default: {} })
  audit!: Record<string, unknown>;
}

export const MentorReviewSignalSchema = SchemaFactory.createForClass(MentorReviewSignal);
MentorReviewSignalSchema.index({ mentorId: 1, reviewId: 1, signalType: 1 }, { unique: true });
