import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CareerVisibilityDocument = HydratedDocument<CareerVisibility>;

export enum VisibilityAudience { PUBLIC = 'public', RECRUITERS = 'recruiters', MENTORS = 'mentors', COMMUNITY = 'community', PRIVATE = 'private' }

@Schema({ _id: false })
export class FieldVisibility {
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) experience!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) education!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) skills!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) portfolio!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) availability!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) location!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) contact!: VisibilityAudience;
  @Prop({ required: true, enum: VisibilityAudience, default: VisibilityAudience.PRIVATE }) opportunitySeekingStatus!: VisibilityAudience;
}
const FieldVisibilitySchema = SchemaFactory.createForClass(FieldVisibility);

@Schema({ timestamps: true, collection: 'career_visibility_settings' })
export class CareerVisibility {
  @Prop({ required: true, index: true, unique: true }) userId!: string;
  @Prop({ type: FieldVisibilitySchema, default: () => ({}) }) fields!: FieldVisibility;
  @Prop({ default: 1 }) version!: number;
  @Prop({ type: String, default: null }) lastChangedBy!: string | null;
}

export const CareerVisibilitySchema = SchemaFactory.createForClass(CareerVisibility);
