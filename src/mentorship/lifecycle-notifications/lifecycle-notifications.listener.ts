import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvents } from '../../events/event-names';
import type {
  MentorshipEngagementActivatedPayload,
  MentorshipProposalClosedPayload,
  MentorshipProposalEventPayload,
} from '../../events/payloads/mentorship.payload';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import {
  NoticeIntent,
  engagementActivated,
  proposalAdjusted,
  proposalClosed,
  proposalCreated,
} from './lifecycle-event.mapper';
import { LifecycleNotificationsService } from './lifecycle-notifications.service';

/**
 * Turns domain events into outbox rows. Listeners run asynchronously and
 * swallow every error, so a notification problem can never fail or slow the
 * domain operation that emitted the event.
 *
 * Application decisions are deliberately not handled here: the existing
 * MentorshipDecisionDispatcher already notifies applicants, and handling them
 * twice would send duplicates.
 */
@Injectable()
export class LifecycleNotificationsListener {
  private readonly logger = new Logger(LifecycleNotificationsListener.name);

  constructor(
    private readonly service: LifecycleNotificationsService,
    private readonly telemetry: MentorshipTelemetry,
  ) {}

  @OnEvent(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, { async: true })
  onProposalCreated(p: MentorshipProposalEventPayload): Promise<void> {
    return this.handle('proposal.created', () => proposalCreated(p));
  }

  @OnEvent(DomainEvents.MENTORSHIP_PROPOSAL_ADJUSTED, { async: true })
  onProposalAdjusted(p: MentorshipProposalEventPayload): Promise<void> {
    return this.handle('proposal.adjusted', () => proposalAdjusted(p));
  }

  @OnEvent(DomainEvents.MENTORSHIP_PROPOSAL_CLOSED, { async: true })
  onProposalClosed(p: MentorshipProposalClosedPayload): Promise<void> {
    return this.handle('proposal.closed', () => proposalClosed(p));
  }

  @OnEvent(DomainEvents.MENTORSHIP_ENGAGEMENT_ACTIVATED, { async: true })
  onEngagementActivated(
    p: MentorshipEngagementActivatedPayload,
  ): Promise<void> {
    return this.handle('engagement.activated', () => engagementActivated(p));
  }

  private async handle(kind: string, build: () => NoticeIntent): Promise<void> {
    try {
      await this.service.enqueue(build());
    } catch (err) {
      this.telemetry.count('mentorship_notification_enqueue_errors_total', {
        kind,
      });
      this.logger.error(
        `enqueue failed kind=${kind} error=${(err as Error).name}`,
      );
    }
  }
}
