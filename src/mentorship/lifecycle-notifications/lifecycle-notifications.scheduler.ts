import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import { LifecycleNotificationsService } from './lifecycle-notifications.service';

/** Runs the dispatcher on a timer. Safe on many instances: rows are claimed with leases. */
@Injectable()
export class LifecycleNotificationsScheduler {
  private readonly logger = new Logger(LifecycleNotificationsScheduler.name);
  private running = false;

  constructor(
    private readonly service: LifecycleNotificationsService,
    private readonly telemetry: MentorshipTelemetry,
  ) {}

  @Interval('mentorship-notification-dispatch', 15_000)
  async tick(): Promise<void> {
    if (this.running || !this.service.settings.dispatchEnabled) return;
    this.running = true;
    try {
      await this.service.dispatchDue();
    } catch (err) {
      this.telemetry.count('mentorship_notification_dispatch_errors_total');
      this.logger.error(`dispatch tick failed error=${(err as Error).name}`);
    } finally {
      this.running = false;
    }
  }
}
