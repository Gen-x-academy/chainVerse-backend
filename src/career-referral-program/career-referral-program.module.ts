import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  EmployerProfile,
  EmployerProfileSchema,
} from '../career-employer/schemas/employer-profile.schema';
import {
  ReferralRewardProgramme,
  ReferralRewardProgrammeSchema,
} from '../career-referral/schemas/referral-reward-programme.schema';
import { AuditModule } from '../common/audit/audit.module';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from '../organization-member/schemas/organization-member.schema';
import {
  EmployerReferral,
  EmployerReferralSchema,
} from './employer-referral.schema';
import { EmployerReferralService } from './employer-referral.service';
import { ReferralInviteService } from './referral-invite.service';
import {
  EmployerReferralAdminController,
  EmployerReferralController,
} from './referral-program.controller';
import {
  ReferralProgram,
  ReferralProgramSchema,
} from './referral-program.schema';
import { ReferralProgramService } from './referral-program.service';

/** CAREER-134: employer referral programs and consented referrals. */
@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: ReferralProgram.name, schema: ReferralProgramSchema },
      { name: EmployerReferral.name, schema: EmployerReferralSchema },
      { name: EmployerProfile.name, schema: EmployerProfileSchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
      {
        name: ReferralRewardProgramme.name,
        schema: ReferralRewardProgrammeSchema,
      },
    ]),
  ],
  controllers: [EmployerReferralAdminController, EmployerReferralController],
  providers: [
    ReferralProgramService,
    EmployerReferralService,
    ReferralInviteService,
  ],
  exports: [ReferralProgramService, EmployerReferralService],
})
export class CareerReferralProgramModule {}
