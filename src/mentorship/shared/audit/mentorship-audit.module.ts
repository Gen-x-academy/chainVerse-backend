import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MentorshipAuditEvent,
  MentorshipAuditEventSchema,
} from './mentorship-audit-event.schema';
import { MentorshipAuditService } from './mentorship-audit.service';
import { MentorshipAuditController } from './mentorship-audit.controller';
import { MentorshipTelemetry } from '../mentorship-telemetry.service';
import { MentorshipAuthGuard } from '../mentorship-auth.guard';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MentorshipAuditEvent.name, schema: MentorshipAuditEventSchema },
    ]),
  ],
  controllers: [MentorshipAuditController],
  providers: [
    MentorshipAuditService,
    MentorshipTelemetry,
    MentorshipAuthGuard,
  ],
  exports: [MentorshipAuditService],
})
export class MentorshipAuditModule {}
