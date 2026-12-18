import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MentorReviewDocument = HydratedDocument<MentorReview>;

export enum ReviewModerationStatus {
  VISIBLE = 'VISIBLE',
  HIDDEN = 'HIDDEN',
  PENDING = 'PENDING',
}

@Schema({ _id: false })
export class MentorReviewResponse {
  @Prop({ required: true })
  mentorId!: string;

  @Prop({ required: true, maxlength: 2000 })
  body!: string;

  @Prop({ required: true })
  createdAt!: Date;

  @Prop()
  updatedAt?: Date;
}

@Schema({ timestamps: true })
export class MentorReview {
  @Prop({ required: true, index: true })
  engagementId!: string;

  @Prop({ required: true, index: true })
  mentorId!: string;

  @Prop({ required: true, index: true })
  reviewerId!: string;

  @Prop({ required: true, min: 1, max: 5 })
  rating!: number;

  @Prop({ maxlength: 2000 })
  comment?: string;

  @Prop({ type: Object, default: {} })
  dimensions!: Record<string, number>;

  @Prop({ required: true, enum: ReviewModerationStatus, default: ReviewModerationStatus.VISIBLE })
  moderationStatus!: ReviewModerationStatus;

  @Prop({ type: Object })
  response?: MentorReviewResponse;

  @Prop({ type: [Object], default: [] })
  editHistory!: Array<Record<string, unknown>>;

  @Prop({ default: false })
  moderationRequested!: boolean;

  @Prop()
  moderationRequestReason?: string;

  @Prop({ type: Object, default: {} })
  audit!: Record<string, unknown>;
}

export const MentorReviewSchema = SchemaFactory.createForClass(MentorReview);
MentorReviewSchema.index({ engagementId: 1, reviewerId: 1 }, { unique: true });
