import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../common/audit/audit.module';
import {
  ReferralReward,
  ReferralRewardSchema,
} from './schemas/referral-reward.schema';
import {
  ReferralRewardProgramme,
  ReferralRewardProgrammeSchema,
} from './schemas/referral-reward-programme.schema';
import { ReferralRewardService } from './services/referral-reward.service';
import { ReferralRewardController } from './controllers/referral-reward.controller';
import { ReferralRewardExpiryJob } from './jobs/referral-reward-expiry.job';

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: ReferralReward.name, schema: ReferralRewardSchema },
      { name: ReferralRewardProgramme.name, schema: ReferralRewardProgrammeSchema },
    ]),
  ],
  controllers: [ReferralRewardController],
  providers: [ReferralRewardService, ReferralRewardExpiryJob],
  exports: [ReferralRewardService],
})
export class CareerReferralModule {}
