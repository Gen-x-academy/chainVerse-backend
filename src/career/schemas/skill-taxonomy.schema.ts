import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SkillTaxonomyDocument = HydratedDocument<SkillTaxonomy>;

export enum SkillStatus {
  ACTIVE = 'active',
  DEPRECATED = 'deprecated',
}

@Schema({ _id: false })
export class SkillProficiencyLevel {
  @Prop({ required: true, trim: true, maxlength: 60 })
  key!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  label!: string;

  @Prop({ required: true, min: 0, max: 10 })
  rank!: number;

  @Prop({ trim: true, maxlength: 500 })
  description?: string;
}
const SkillProficiencyLevelSchema = SchemaFactory.createForClass(SkillProficiencyLevel);

@Schema({ timestamps: true, collection: 'career_skill_taxonomy' })
export class SkillTaxonomy {
  @Prop({ required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({ required: true, trim: true, maxlength: 140, lowercase: true, index: true })
  slug!: string;

  @Prop({ required: true, trim: true, maxlength: 64, index: true })
  stableId!: string;

  @Prop({ type: String, default: null, index: true })
  parentSkillId!: string | null;

  @Prop({ type: [String], default: [] })
  aliases!: string[];

  @Prop({ type: [SkillProficiencyLevelSchema], default: [] })
  proficiencyLevels!: SkillProficiencyLevel[];

  @Prop({ type: [String], default: [] })
  evidenceRequirements!: string[];

  @Prop({ required: true, enum: SkillStatus, default: SkillStatus.ACTIVE, index: true })
  status!: SkillStatus;

  @Prop({ type: String, default: null })
  replacedBySkillId!: string | null;

  @Prop({ trim: true, maxlength: 500 })
  deprecationReason?: string;

  @Prop({ required: true, default: 1 })
  version!: number;

  @Prop({ type: String, default: null })
  lastChangedBy!: string | null;

  @Prop({ type: String, default: null })
  lastChangeReason!: string | null;
}

export const SkillTaxonomySchema = SchemaFactory.createForClass(SkillTaxonomy);
SkillTaxonomySchema.index({ stableId: 1 }, { unique: true });
SkillTaxonomySchema.index({ slug: 1 }, { unique: true });
SkillTaxonomySchema.index({ name: 'text', aliases: 'text', slug: 'text' });
