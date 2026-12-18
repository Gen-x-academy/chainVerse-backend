import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MentorReputationSnapshotDocument = HydratedDocument<MentorReputationSnapshot>;

@Schema({ timestamps: true })
export class MentorReputationSnapshot {
  @Prop({ required: true, index: true })
  mentorId!: string;

  /** Versioned formula identifier so calculations are explainable and reproducible. */
  @Prop({ required: true })
  formulaVersion!: string;

  @Prop({ required: true, default: 0 })
  eligibleReviewCount!: number;

  @Prop({ required: true, default: 0 })
  completedEngagementCount!: number;

  @Prop({ required: true, default: 0 })
  reliabilityScore!: number;

  @Prop({ required: true, default: 0 })
  reputationScore!: number;

  /** When true, sample is too small to display as a strong signal. */
  @Prop({ required: true, default: true })
  lowSample!: boolean;

  @Prop({ type: [String], default: [] })
  excludedProtectedAttributes!: string[];

  @Prop({ required: true })
  calculatedAt!: Date;

  @Prop({ type: Object, default: {} })
  breakdown!: Record<string, unknown>;
}

export const MentorReputationSnapshotSchema = SchemaFactory.createForClass(MentorReputationSnapshot);
MentorReputationSnapshotSchema.index({ mentorId: 1, calculatedAt: -1 });
