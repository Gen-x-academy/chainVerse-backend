import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SafetyLegalHoldDocument = HydratedDocument<SafetyLegalHold>;

export enum SafetyRecordCategory {
  REPORT = 'REPORT',
  EVIDENCE = 'EVIDENCE',
  MESSAGE = 'MESSAGE',
  RECORDING = 'RECORDING',
}

@Schema({ timestamps: true })
export class SafetyLegalHold {
  @Prop({ required: true, enum: SafetyRecordCategory, index: true })
  category!: SafetyRecordCategory;

  @Prop({ required: true, index: true })
  recordId!: string;

  @Prop({ required: true })
  reason!: string;

  @Prop({ required: true })
  placedBy!: string;

  @Prop({ default: true, index: true })
  active!: boolean;

  @Prop()
  releasedBy?: string;

  @Prop()
  releasedAt?: Date;

  @Prop({ type: Object, default: {} })
  audit!: Record<string, unknown>;
}

export const SafetyLegalHoldSchema = SchemaFactory.createForClass(SafetyLegalHold);
SafetyLegalHoldSchema.index({ category: 1, recordId: 1, active: 1 });
