import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TeamConflict } from './entities/team-conflict.entity';
import { TeamConflictDeclaration } from './entities/team-conflict-declaration.entity';
import { TeamConflictCheck } from './entities/team-conflict-check.entity';
import { TeamConflictAudit } from './entities/team-conflict-audit.entity';
import { TeamConflictDetectorService } from './services/team-conflict-detector.service';
import { TeamConflictGateService } from './services/team-conflict-gate.service';
import { TeamConflictDeclarationService } from './services/team-conflict-declaration.service';
import { TeamConflictAuditService } from './services/team-conflict-audit.service';
import { TeamConflictAuthorizationService } from './services/team-conflict-authorization.service';
import { TeamConflictController } from './team-conflicts.controller';
import { TeamConflictRepository } from './repositories/team-conflict.repository';
import { TeamConflictDeclarationRepository } from './repositories/team-conflict-declaration.repository';
import { TeamConflictCheckRepository } from './repositories/team-conflict-check.repository';
import { TeamConflictAuditRepository } from './repositories/team-conflict-audit.repository';
import { TeamConflictErrorFactory } from './errors/team-conflict-error.factory';
import { TeamConflictMetricsService } from './observability/team-conflict-metrics.service';
import { TeamConflictLoggerService } from './observability/team-conflict-logger.service';
import { TeamConflictIdempotencyService } from './services/team-conflict-idempotency.service';
import { TeamConflictPolicy } from './policies/team-conflict.policy';

/**
 * TeamConflictsModule — CAPSTONE-045
 *
 * Detects team conflicts of interest across supervision, grading, employment,
 * sponsor, financial, family and declared relationships before activation and
 * review assignment.
 *
 * Design notes:
 * - All persistence is tenant-scoped; repositories require an explicit tenantId.
 * - Authorization is deny-by-default via TeamConflictPolicy + AuthorizationService.
 * - Audit records store only conflict category codes and opaque identifiers —
 *   never relationship payloads, names, emails or financial details.
 * - Declaration and check endpoints are idempotent via IdempotencyService.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      TeamConflict,
      TeamConflictDeclaration,
      TeamConflictCheck,
      TeamConflictAudit,
    ]),
  ],
  controllers: [TeamConflictController],
  providers: [
    // Repositories
    TeamConflictRepository,
    TeamConflictDeclarationRepository,
    TeamConflictCheckRepository,
    TeamConflictAuditRepository,

    // Domain services
    TeamConflictDetectorService,
    TeamConflictGateService,
    TeamConflictDeclarationService,
    TeamConflictAuditService,
    TeamConflictAuthorizationService,
    TeamConflictIdempotencyService,

    // Policy & errors
    TeamConflictPolicy,
    TeamConflictErrorFactory,

    // Observability
    TeamConflictMetricsService,
    TeamConflictLoggerService,
  ],
  exports: [
    TeamConflictDetectorService,
    TeamConflictGateService,
    TeamConflictDeclarationService,
    TeamConflictAuthorizationService,
  ],
})
export class TeamConflictsModule {}