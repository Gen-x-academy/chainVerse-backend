import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { EmailModule } from '../../email/email.module';
import { MetricsModule } from '../../metrics/metrics.module';
import {
  Notification,
  NotificationSchema,
} from '../../notification/schemas/notification.schema';
import {
  Student,
  StudentSchema,
} from '../../student-auth/schemas/student.schema';
import { Tutor, TutorSchema } from '../../tutor/schemas/tutor.schema';
import { NotificationPreferencesModule } from '../notification-preferences/notification-preferences.module';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import {
  CHANNEL_ADAPTERS,
  EmailChannelAdapter,
  InAppChannelAdapter,
  MongoRecipientDirectory,
  RecipientDirectory,
} from './channel-adapters';
import { LifecycleNotificationsController } from './lifecycle-notifications.controller';
import { LifecycleNotificationsListener } from './lifecycle-notifications.listener';
import { LifecycleNotificationsScheduler } from './lifecycle-notifications.scheduler';
import { LifecycleNotificationsService } from './lifecycle-notifications.service';
import {
  NotificationOutbox,
  NotificationOutboxSchema,
} from './schemas/notification-outbox.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: NotificationOutbox.name, schema: NotificationOutboxSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: Student.name, schema: StudentSchema },
      { name: Tutor.name, schema: TutorSchema },
    ]),
    EmailModule,
    MetricsModule,
    NotificationPreferencesModule,
  ],
  controllers: [LifecycleNotificationsController],
  providers: [
    MentorshipTelemetry,
    InAppChannelAdapter,
    EmailChannelAdapter,
    {
      provide: CHANNEL_ADAPTERS,
      useFactory: (a: InAppChannelAdapter, b: EmailChannelAdapter) => [a, b],
      inject: [InAppChannelAdapter, EmailChannelAdapter],
    },
    { provide: RecipientDirectory, useClass: MongoRecipientDirectory },
    LifecycleNotificationsService,
    LifecycleNotificationsListener,
    LifecycleNotificationsScheduler,
  ],
  exports: [LifecycleNotificationsService],
})
export class LifecycleNotificationsModule {}
