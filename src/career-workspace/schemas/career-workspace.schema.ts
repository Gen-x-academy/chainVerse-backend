import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CareerWorkspaceDocument = HydratedDocument<CareerWorkspace>;
export type CareerRoleContextDocument = HydratedDocument<CareerRoleContext>;
export type CareerProfileExportDocument = HydratedDocument<CareerProfileExport>;
export type CareerTeamInviteDocument = HydratedDocument<CareerTeamInvite>;

export enum CareerRoleType { CANDIDATE='candidate', ALUMNI='alumni', COACH='coach', RECRUITER='recruiter', INTERVIEWER='interviewer' }
export enum WorkspaceOnboardingStatus { NOT_STARTED='not_started', IN_PROGRESS='in_progress', COMPLETED='completed' }
export enum InviteStatus { PENDING='pending', ACCEPTED='accepted', REVOKED='revoked', EXPIRED='expired' }

@Schema({ _id: false })
class OnboardingStep { @Prop({ required: true }) key!: string; @Prop({ default: false }) done!: boolean; @Prop({ type: Date, default: null }) doneAt!: Date | null; }
const OnboardingStepSchema = SchemaFactory.createForClass(OnboardingStep);

@Schema({ timestamps: true, collection: 'career_workspaces' })
export class CareerWorkspace {
  @Prop({ required: true, unique: true, index: true }) organizationId!: string;
  @Prop({ required: true, trim: true, maxlength: 160 }) name!: string;
  @Prop({ required: true, enum: WorkspaceOnboardingStatus, default: WorkspaceOnboardingStatus.NOT_STARTED }) onboardingStatus!: WorkspaceOnboardingStatus;
  @Prop({ type: [OnboardingStepSchema], default: [] }) onboardingSteps!: OnboardingStep[];
  @Prop({ default: 1 }) version!: number;
  @Prop({ type: String, default: null }) createdBy!: string | null;
}
export const CareerWorkspaceSchema = SchemaFactory.createForClass(CareerWorkspace);

@Schema({ timestamps: true, collection: 'career_role_contexts' })
export class CareerRoleContext {
  @Prop({ required: true, unique: true, index: true }) userId!: string;
  @Prop({ type: [String], enum: CareerRoleType, default: [] }) availableRoles!: CareerRoleType[];
  @Prop({ required: true, enum: CareerRoleType, default: CareerRoleType.CANDIDATE }) activeRole!: CareerRoleType;
  @Prop({ type: String, default: null }) organizationId!: string | null; // for recruiter/interviewer contexts
  @Prop({ default: 1 }) version!: number;
}
export const CareerRoleContextSchema = SchemaFactory.createForClass(CareerRoleContext);

@Schema({ timestamps: true, collection: 'career_profile_exports' })
export class CareerProfileExport {
  @Prop({ required: true, index: true }) userId!: string;
  @Prop({ required: true }) format!: string; // json
  @Prop({ type: [String], default: [] }) sections!: string[];
  @Prop({ required: true }) status!: string; // ready
  @Prop({ type: Object, required: true }) payload!: Record<string, unknown>;
  @Prop({ required: true }) checksum!: string;
  @Prop({ default: 1 }) version!: number;
}
export const CareerProfileExportSchema = SchemaFactory.createForClass(CareerProfileExport);
CareerProfileExportSchema.index({ userId: 1, createdAt: -1 });

@Schema({ timestamps: true, collection: 'career_team_invites' })
export class CareerTeamInvite {
  @Prop({ required: true, index: true }) organizationId!: string;
  @Prop({ required: true, trim: true, lowercase: true }) email!: string;
  @Prop({ required: true, enum: CareerRoleType }) role!: CareerRoleType; // recruiter/interviewer/coach
  @Prop({ required: true, enum: InviteStatus, default: InviteStatus.PENDING, index: true }) status!: InviteStatus;
  @Prop({ required: true }) invitedBy!: string;
  @Prop({ type: String, default: null }) acceptedBy!: string | null;
  @Prop({ required: true, unique: true, index: true }) token!: string;
  @Prop({ type: Date, required: true }) expiresAt!: Date;
  @Prop({ default: 1 }) version!: number;
  @Prop({ type: String, default: null }) reason!: string | null;
}
export const CareerTeamInviteSchema = SchemaFactory.createForClass(CareerTeamInvite);
CareerTeamInviteSchema.index({ organizationId: 1, email: 1, status: 1 });
