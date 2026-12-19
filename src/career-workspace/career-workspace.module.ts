import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../common/audit/audit.module';
import { OrganizationMember, OrganizationMemberSchema } from '../organization-member/schemas/organization-member.schema';
import { Schema } from 'mongoose';
import { CareerProfileExport, CareerProfileExportSchema, CareerRoleContext, CareerRoleContextSchema, CareerTeamInvite, CareerTeamInviteSchema, CareerWorkspace, CareerWorkspaceSchema } from './schemas/career-workspace.schema';
import { CareerWorkspaceService } from './services/career-workspace.service';
import { CareerWorkspaceController } from './controllers/career-workspace.controller';

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: CareerWorkspace.name, schema: CareerWorkspaceSchema },
      { name: CareerRoleContext.name, schema: CareerRoleContextSchema },
      { name: CareerProfileExport.name, schema: CareerProfileExportSchema },
      { name: CareerTeamInvite.name, schema: CareerTeamInviteSchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
      { name: 'CareerProfileRecord', schema: new Schema({}, { strict: false, collection: 'career_profiles' }) },
    ]),
  ],
  controllers: [CareerWorkspaceController],
  providers: [CareerWorkspaceService],
  exports: [CareerWorkspaceService],
})
export class CareerWorkspaceModule {}
