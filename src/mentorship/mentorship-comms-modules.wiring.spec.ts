import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule } from '@nestjs/jwt';
import { getConnectionToken } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { SessionService } from '../session/session.service';
import { LifecycleNotificationsModule } from './lifecycle-notifications/lifecycle-notifications.module';
import { LifecycleNotificationsService } from './lifecycle-notifications/lifecycle-notifications.service';
import { MentorshipMessagingModule } from './messaging/mentorship-messaging.module';
import { MentorshipMessagingService } from './messaging/mentorship-messaging.service';
import { NotificationPreferencesModule } from './notification-preferences/notification-preferences.module';
import { NotificationPreferencesService } from './notification-preferences/notification-preferences.service';
import { InMemoryModel } from './testing/in-memory-model.testkit';

/** Stands in for the MongooseModule.forRoot connection: every model is an in-memory fake. */
@Global()
@Module({
  providers: [
    {
      provide: getConnectionToken(),
      useValue: { model: () => new InMemoryModel(), models: {} },
    },
    // The existing MentorshipBlockingModule guards a controller with JwtAuthGuard, which needs this.
    { provide: SessionService, useValue: {} },
  ],
  exports: [getConnectionToken(), SessionService],
})
class FakeConnectionModule {}

describe('MENTOR-101/102/103 module wiring', () => {
  it('the real modules resolve every dependency and expose their services', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        EventEmitterModule.forRoot(),
        ScheduleModule.forRoot(),
        JwtModule.register({ global: true, secret: 'x' }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
        FakeConnectionModule,
        MentorshipMessagingModule,
        NotificationPreferencesModule,
        LifecycleNotificationsModule,
      ],
    }).compile();

    expect(moduleRef.get(MentorshipMessagingService)).toBeDefined();
    expect(moduleRef.get(NotificationPreferencesService)).toBeDefined();
    expect(moduleRef.get(LifecycleNotificationsService)).toBeDefined();
    await moduleRef.close();
  });
});
