import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../common/audit/audit.module';
import { OrganizationMember, OrganizationMemberSchema } from '../organization-member/schemas/organization-member.schema';
import { EmployerProfile, EmployerProfileSchema } from './schemas/employer-profile.schema';
import { EmployerPolicy, EmployerPolicySchema } from './schemas/employer-policy.schema';
import { EmployerProfileService } from './services/employer-profile.service';
import { EmployerPolicyService } from './services/employer-policy.service';
import { EmployerProfileController } from './controllers/employer-profile.controller';
import { EmployerPolicyController } from './controllers/employer-policy.controller';

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: EmployerProfile.name, schema: EmployerProfileSchema },
      { name: EmployerPolicy.name, schema: EmployerPolicySchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
    ]),
  ],
  controllers: [EmployerProfileController, EmployerPolicyController],
  providers: [EmployerProfileService, EmployerPolicyService],
  exports: [EmployerProfileService, EmployerPolicyService],
})
export class CareerEmployerModule {}
