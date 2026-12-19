import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CapstoneProposalDraft } from './entities/capstone-proposal-draft.entity';
import { CapstoneProposalRevision } from './entities/capstone-proposal-revision.entity';
import { CapstoneProposalsController } from './capstone-proposals.controller';
import { CapstoneProposalsService } from './capstone-proposals.service';
import { CapstoneProposalsRepository } from './capstone-proposals.repository';
import { CapstoneProposalsAuditService } from './capstone-proposals-audit.service';
import { CapstoneProposalsMetrics } from './capstone-proposals.metrics';
import { CapstoneProposalsAuthorizationGuard } from './guards/capstone-proposals-authorization.guard';
import { CapstoneProposalsTenantGuard } from './guards/capstone-proposals-tenant.guard';
import { CapstoneProposalsIdempotencyInterceptor } from './interceptors/capstone-proposals-idempotency.interceptor';
import { CapstoneProposalsConflictInterceptor } from './interceptors/capstone-proposals-conflict.interceptor';
import { CapstoneProposalsConfig } from './capstone-proposals.config';
import { CapstoneProposalsHealthIndicator } from './capstone-proposals.health';

/**
 * Capstone Proposals module.
 *
 * Implements CAPSTONE-033 (create capstone proposal drafts) and
 * CAPSTONE-034 (autosave proposal revisions).
 *
 * Design notes:
 * - All persistence is tenant-scoped; every query is filtered by tenantId.
 * - Authorization is deny-by-default via CapstoneProposalsAuthorizationGuard
 *   and CapstoneProposalsTenantGuard.
 * - Draft creation is idempotent via an idempotency key scoped to
 *   (tenantId, actorId, key).
 * - Autosave uses optimistic concurrency with monotonic revision tokens and
 *   per-field timestamps; stale writes return stable error codes
 *   (CAPSTONE_PROPOSAL_REVISION_CONFLICT).
 * - Offline recovery is supported by fetching the latest revision snapshot.
 * - Audit records never include private proposal payloads (title, abstract,
 *   problem, objectives, methods, expected outputs, timeline, risks,
 *   resources, preferred roles); only identifiers, revision tokens, field
 *   names, and outcome codes are recorded.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      CapstoneProposalDraft,
      CapstoneProposalRevision,
    ]),
  ],
  controllers: [CapstoneProposalsController],
  providers: [
    CapstoneProposalsConfig,
    CapstoneProposalsService,
    CapstoneProposalsRepository,
    CapstoneProposalsAuditService,
    CapstoneProposalsMetrics,
    CapstoneProposalsAuthorizationGuard,
    CapstoneProposalsTenantGuard,
    CapstoneProposalsIdempotencyInterceptor,
    CapstoneProposalsConflictInterceptor,
    CapstoneProposalsHealthIndicator,
  ],
  exports: [
    CapstoneProposalsService,
    CapstoneProposalsRepository,
    CapstoneProposalsMetrics,
  ],
})
export class CapstoneProposalsModule {}