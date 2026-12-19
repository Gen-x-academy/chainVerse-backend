import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type EmployerPolicyDocument = HydratedDocument<EmployerPolicy>;

@Schema({ _id: false })
export class PolicySection {
  @Prop({ required: true, trim: true, maxlength: 80 }) key!: string;
  @Prop({ required: true, trim: true, maxlength: 120 }) title!: string;
  @Prop({ required: true, trim: true, maxlength: 10000 }) body!: string;
}
const PolicySectionSchema = SchemaFactory.createForClass(PolicySection);

@Schema({ timestamps: true, collection: 'career_employer_policies' })
export class EmployerPolicy {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, min: 1 }) version!: number;
  @Prop({ default: true }) isCurrent!: boolean;
  @Prop({ type: [PolicySectionSchema], default: [] }) sections!: PolicySection[];
  @Prop({ trim: true, maxlength: 500 }) changeSummary?: string;
  @Prop({ required: true }) createdBy!: string;
  @Prop({ type: Date, default: null }) effectiveAt!: Date | null;
}

export const EmployerPolicySchema = SchemaFactory.createForClass(EmployerPolicy);
EmployerPolicySchema.index({ organizationId: 1, version: -1 }, { unique: true });
EmployerPolicySchema.index({ organizationId: 1, isCurrent: 1 });
