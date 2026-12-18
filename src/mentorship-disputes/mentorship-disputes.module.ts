import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MentorshipDisputesController } from './mentorship-disputes.controller';
import { MentorshipDisputesService } from './mentorship-disputes.service';
import { MentorshipDispute, MentorshipDisputeSchema } from './schemas/mentorship-dispute.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: MentorshipDispute.name, schema: MentorshipDisputeSchema }])],
  controllers: [MentorshipDisputesController],
  providers: [MentorshipDisputesService],
  exports: [MentorshipDisputesService],
})
export class MentorshipDisputesModule {}
