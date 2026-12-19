import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MetricsModule } from '../../metrics/metrics.module';
import {
  WorkerUpload,
  WorkerUploadSchema,
} from '../../worker/schemas/worker-upload.schema';
import { MentorshipBlockingModule } from '../blocking/blocking.module';
import {
  MatchProposal,
  MatchProposalSchema,
} from '../schemas/match-proposal.schema';
import {
  MentorshipEngagement,
  MentorshipEngagementSchema,
} from '../schemas/mentorship-engagement.schema';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import { MessageModerationRunner } from './message-moderation';
import { MessagingAccessPolicy } from './messaging-access.policy';
import { MessagingAttachmentPolicy } from './messaging-attachment.policy';
import { MentorshipMessagingController } from './mentorship-messaging.controller';
import { MentorshipMessagingRetentionService } from './mentorship-messaging-retention.service';
import { MentorshipMessagingService } from './mentorship-messaging.service';
import {
  MessagingFlag,
  MessagingFlagSchema,
} from './schemas/messaging-flag.schema';
import {
  MessagingMessage,
  MessagingMessageSchema,
} from './schemas/messaging-message.schema';
import {
  MessagingThread,
  MessagingThreadSchema,
} from './schemas/messaging-thread.schema';

/**
 * To add a screening hook, provide MESSAGE_MODERATION_HOOKS (an array of
 * MessageModerationHook) in a module that imports this one and re-provides
 * MessageModerationRunner, or override the token in this module.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MessagingThread.name, schema: MessagingThreadSchema },
      { name: MessagingMessage.name, schema: MessagingMessageSchema },
      { name: MessagingFlag.name, schema: MessagingFlagSchema },
      { name: MatchProposal.name, schema: MatchProposalSchema },
      { name: MentorshipEngagement.name, schema: MentorshipEngagementSchema },
      { name: WorkerUpload.name, schema: WorkerUploadSchema },
    ]),
    MentorshipBlockingModule,
    MetricsModule,
  ],
  controllers: [MentorshipMessagingController],
  providers: [
    MentorshipTelemetry,
    MessagingAccessPolicy,
    MessagingAttachmentPolicy,
    MessageModerationRunner,
    MentorshipMessagingService,
    MentorshipMessagingRetentionService,
  ],
  exports: [MentorshipMessagingService],
})
export class MentorshipMessagingModule {}
