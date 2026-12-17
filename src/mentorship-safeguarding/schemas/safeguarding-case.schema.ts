import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SafeguardingCaseDocument = HydratedDocument<SafeguardingCase>;

export enum SafeguardingCategory {
  PROFILE = 'PROFILE',
  MESSAGE = 'MESSAGE',
  SESSION = 'SESSION',
  PAYMENT = 'PAYMENT',
  OFFLINE_CONDUCT = 'OFFLINE_CONDUCT',
}

export enum SafeguardingSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export enum SafeguardingCaseStatus {
  OPEN = 'OPEN',
  TRIAGED = 'TRIAGED',
  UNDER_REVIEW = 'UNDER_REVIEW',
  ACTIONED = 'ACTIONED',
  CLOSED = 'CLOSED',
}

@Schema({ timestamps: true })
export class SafeguardingCase {
  @Prop({ required: true })
  caseNumber!: string;

  @Prop({ required: true, index: true })
  reporterId!: string;

  @Prop({ required: true, index: true })
  subjectId!: string;

  @Prop({ required: true, enum: SafeguardingCategory })
  category!: SafeguardingCategory;

  @Prop({ required: true, enum: SafeguardingSeverity, default: SafeguardingSeverity.MEDIUM })
  severity!: SafeguardingSeverity;

  @Prop({ required: true, maxlength: 2000 })
  description!: string;

  @Prop({ type: [String], default: [] })
  evidenceReferences!: string[];

  @Prop({ default: false })
  urgent!: boolean;

  @Prop({ required: true, enum: SafeguardingCaseStatus, default: SafeguardingCaseStatus.OPEN })
  status!: SafeguardingCaseStatus;

  @Prop()
  assigneeId?: string;

  @Prop()
  triageNotes?: string;

  @Prop({ type: [String], default: [] })
  protectiveMeasures!: string[];

  @Prop()
  protectiveMeasuresExpiry?: Date;

  @Prop({ type: Object, default: {} })
  audit!: Record<string, unknown>;
}

export const SafeguardingCaseSchema = SchemaFactory.createForClass(SafeguardingCase);
SafeguardingCaseSchema.index({ caseNumber: 1 }, { unique: true });
