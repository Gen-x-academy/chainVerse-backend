import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';

import { ProposalEligibilityController } from './proposal-eligibility.controller';
import { ProposalEligibilityService } from './proposal-eligibility.service';
import { ProposalEligibilityAuditService } from './proposal-eligibility-audit.service';
import { ProposalEligibilityCacheService } from './proposal-eligibility-cache.service';
import { ProposalEligibilityRepository } from './proposal-eligibility.repository';
import { ProposalEligibilityEntity } from './entities/proposal-eligibility.entity';
import { ProposalEligibilityRuleEntity } from './entities/proposal-eligibility-rule.entity';
import { ProposalEligibilityAuditEntity } from './entities/proposal-eligibility-audit.entity';
import { ProposalEligibilityRuleEvaluator } from './rules/proposal-eligibility-rule.evaluator';
import { ProposalEligibilityRuleRegistry } from './rules/proposal-eligibility-rule.registry';
import { ProposalEligibilityGuard } from './guards/proposal-eligibility.guard';
import { ProposalEligibilityTenantGuard } from './guards/proposal-eligibility-tenant.guard';
import { ProposalEligibilityMetrics } from './observability/proposal-eligibility.metrics';
import { ProposalEligibilityLogger } from './observability/proposal-eligibility.logger';
import { ProposalEligibilityHealthIndicator } from './observability/proposal-eligibility.health';

/**
 * CAPSTONE-037 — Proposal eligibility preflight.
 *
 * Evaluates the current call rules against a proposal draft before submission and
 * returns a structured `pass` | `fail` | `needs_information` outcome with safe,
 * non-sensitive explanations and remediation hints.
 *
 * Privacy boundary: proposal content, identity data, safety reports and financial
 * details never leave this module through logs, telemetry or audit records. Only
 * rule identifiers, outcome codes and opaque correlation ids are emitted.
 */
@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([
      ProposalEligibilityEntity,
      ProposalEligibilityRuleEntity,
      ProposalEligibilityAuditEntity,
    ]),
  ],
  controllers: [ProposalEligibilityController],
  providers: [
    ProposalEligibilityService,
    ProposalEligibilityRepository,
    ProposalEligibilityAuditService,
    ProposalEligibilityCacheService,
    ProposalEligibilityRuleEvaluator,
    ProposalEligibilityRuleRegistry,
    ProposalEligibilityGuard,
    ProposalEligibilityTenantGuard,
    ProposalEligibilityMetrics,
    ProposalEligibilityLogger,
    ProposalEligibilityHealthIndicator,
  ],
  exports: [
    ProposalEligibilityService,
    ProposalEligibilityRuleEvaluator,
    ProposalEligibilityRuleRegistry,
    ProposalEligibilityMetrics,
  ],
})
export class ProposalEligibilityModule {}