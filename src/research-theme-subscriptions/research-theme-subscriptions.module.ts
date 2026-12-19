import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';

import {
  ResearchThemeSubscription,
  ResearchThemeSubscriptionSchema,
} from './schemas/research-theme-subscription.schema';
import { ResearchThemeSubscriptionRepository } from './repositories/research-theme-subscription.repository';
import { ResearchThemeSubscriptionService } from './services/research-theme-subscription.service';
import { ResearchThemeSubscriptionController } from './controllers/research-theme-subscription.controller';
import { ResearchThemeSubscriptionProcessor } from './processors/research-theme-subscription.processor';
import { ResearchThemeSubscriptionScheduler } from './schedulers/research-theme-subscription.scheduler';
import { ResearchThemeSubscriptionAuditService } from './services/research-theme-subscription-audit.service';
import { ResearchThemeSubscriptionEventPublisher } from './events/research-theme-subscription-event.publisher';
import { ResearchThemeSubscriptionEvaluator } from './services/research-theme-subscription-evaluator.service';
import { ResearchThemeSubscriptionAlertDispatcher } from './services/research-theme-subscription-alert-dispatcher.service';
import { NotificationModule } from '../notifications/notification.module';
import { AuditModule } from '../audit/audit.module';
import { OpportunityModule } from '../opportunities/opportunity.module';
import { TenantModule } from '../tenants/tenant.module';
import { AuthModule } from '../auth/auth.module';
import { RESEARCH_THEME_SUBSCRIPTION_QUEUE } from './constants/research-theme-subscription.constants';

/**
 * ResearchThemeSubscriptionsModule (CAPSTONE-031)
 *
 * Provides consent-aware subscriptions to saved searches and research themes,
 * with background evaluation of newly created opportunities and alert dispatch
 * through NotificationService using deterministic deduplication keys.
 *
 * Dependencies:
 *  - Mongoose (persistence, unique compound index for idempotent membership)
 *  - BullMQ (background evaluation queue)
 *  - ScheduleModule (periodic sweep fallback)
 *  - NotificationModule (alert dispatch)
 *  - AuditModule (audit records without private payloads)
 *  - OpportunityModule (opportunity source for matching)
 *  - TenantModule / AuthModule (deny-by-default authorization, tenant boundaries)
 *
 * Privacy boundaries:
 *  - Subscription criteria are stored tenant-scoped and never emitted to logs or
 *    public ledgers; audit records contain identifiers and hashes only.
 *  - Alerts are dispatched only when the subscription is active and consent flags
 *    permit notification delivery.
 *
 * Rollout / rollback:
 *  - Feature-flagged via RESEARCH_THEME_SUBSCRIPTIONS_ENABLED; when disabled the
 *    controller returns 503 and the processor/scheduler no-ops.
 *  - Rollback: disable the flag, drain the queue, and leave persisted subscriptions
 *    intact (no destructive migration). The unique index is additive.
 *
 * Cross-repo CAPSTONE-031 work:
 *  - Frontend: subscription management UI and consent toggles.
 *  - Contracts/Indexer: opportunity-created domain event schema alignment.
 *  - Notifications: alert template and deduplication key contract.
 */
@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    MongooseModule.forFeature([
      {
        name: ResearchThemeSubscription.name,
        schema: ResearchThemeSubscriptionSchema,
      },
    ]),
    BullModule.registerQueue({
      name: RESEARCH_THEME_SUBSCRIPTION_QUEUE,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
    NotificationModule,
    AuditModule,
    OpportunityModule,
    TenantModule,
    AuthModule,
  ],
  controllers: [ResearchThemeSubscriptionController],
  providers: [
    ResearchThemeSubscriptionRepository,
    ResearchThemeSubscriptionService,
    ResearchThemeSubscriptionAuditService,
    ResearchThemeSubscriptionEventPublisher,
    ResearchThemeSubscriptionEvaluator,
    ResearchThemeSubscriptionAlertDispatcher,
    ResearchThemeSubscriptionProcessor,
    ResearchThemeSubscriptionScheduler,
  ],
  exports: [
    ResearchThemeSubscriptionService,
    ResearchThemeSubscriptionRepository,
    ResearchThemeSubscriptionEvaluator,
  ],
})
export class ResearchThemeSubscriptionsModule {}