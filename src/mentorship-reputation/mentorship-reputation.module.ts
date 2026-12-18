import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MentorshipReputationController } from './mentorship-reputation.controller';
import { MentorshipReputationService } from './mentorship-reputation.service';
import { MentorReviewSignal, MentorReviewSignalSchema } from './schemas/mentor-review-signal.schema';
import {
  MentorReputationSnapshot,
  MentorReputationSnapshotSchema,
} from './schemas/mentor-reputation-snapshot.schema';
import { MentorshipCredential, MentorshipCredentialSchema } from './schemas/mentorship-credential.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MentorReviewSignal.name, schema: MentorReviewSignalSchema },
      { name: MentorReputationSnapshot.name, schema: MentorReputationSnapshotSchema },
      { name: MentorshipCredential.name, schema: MentorshipCredentialSchema },
    ]),
  ],
  controllers: [MentorshipReputationController],
  providers: [MentorshipReputationService],
  exports: [MentorshipReputationService],
})
export class MentorshipReputationModule {}
