import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CareerModule } from '../career/career.module';
import {
  ProfessionalReference,
  ProfessionalReferenceSchema,
} from '../career/schemas/professional-reference.schema';
import { CareerReferralModule } from '../career-referral/career-referral.module';
import {
  ReferralReward,
  ReferralRewardSchema,
} from '../career-referral/schemas/referral-reward.schema';
import { AuditModule } from '../common/audit/audit.module';
import {
  Notification,
  NotificationSchema,
} from '../notification/schemas/notification.schema';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from '../organization-member/schemas/organization-member.schema';
import { CareerDisputeCryptoService } from './career-dispute-crypto.service';
import {
  CareerDisputeController,
  RefereeDisputeController,
} from './career-dispute.controller';
import { CareerDispute, CareerDisputeSchema } from './career-dispute.schema';
import { CareerDisputeService } from './career-dispute.service';
import { DisputeNotifierService } from './dispute-notifier.service';
import {
  DisputeSubjects,
  ReferenceDisputeAdapter,
  RewardDisputeAdapter,
} from './dispute-subjects';

/** CAREER-136: disputes about references and referral rewards. */
@Module({
  imports: [
    AuditModule,
    CareerModule,
    CareerReferralModule,
    MongooseModule.forFeature([
      { name: CareerDispute.name, schema: CareerDisputeSchema },
      { name: ProfessionalReference.name, schema: ProfessionalReferenceSchema },
      { name: ReferralReward.name, schema: ReferralRewardSchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
      { name: Notification.name, schema: NotificationSchema },
    ]),
  ],
  controllers: [CareerDisputeController, RefereeDisputeController],
  providers: [
    CareerDisputeService,
    CareerDisputeCryptoService,
    DisputeNotifierService,
    DisputeSubjects,
    ReferenceDisputeAdapter,
    RewardDisputeAdapter,
  ],
  exports: [CareerDisputeService],
})
export class CareerDisputeModule {}
