import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThanOrEqual, DataSource } from 'typeorm';
import { Interval } from '@nestjs/schedule';

import {
  ProjectTeamFormationRequest,
  FormationRequestStatus,
} from './entities/project-team-formation-request.entity';
import {
  ProjectTeamInvitation,
  InvitationStatus,
} from './entities/project-team-invitation.entity';
import {
  ProjectTeam,
  ProjectTeamStatus,
} from './entities/project-team.entity';
import {
  ProjectTeamCapacityReservation,
  CapacityReservationStatus,
} from './entities/project-team-capacity-reservation.entity';
import { ProjectTeamsAuditService } from './project-teams-audit.service';
import { ProjectTeamsMetricsService } from './project-teams-metrics.service';

export interface SweeperRunSummary {
  runId: string;
  startedAt: Date;
  finishedAt: Date;
  expiredFormationRequests: number;
  expiredInvitations: number;
  releasedReservations: number;
  reconciledActivations: number;
  failures: number;
}

const DEFAULT_SWEEP_INTERVAL_MS = 60_000;
const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCHES_PER_RUN = 20;

/**
 * Background sweeper for the project-teams workspace.
 *
 * Responsibilities:
 *  - Expire stale formation requests past their `expiresAt`.
 *  - Expire stale invitations past their `expiresAt`.
 *  - Release capacity reservations that are held for expired/abandoned teams.
 *  - Reconcile interrupted activations (teams stuck in ACTIVATING) using
 *    conditional transitions so concurrent sweeper instances are safe.
 *
 * All state transitions are performed with conditional UPDATE statements
 * (`WHERE status = :expected`) so that concurrent instances and retries
 * cannot duplicate side effects. Audit records are payload-free.
 */
@Injectable()
export class ProjectTeamsSweeperService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProjectTeamsSweeperService.name);
  private readonly sweepIntervalMs: number;
  private readonly batchSize: number;
  private readonly enabled: boolean;
  private running = false;
  private destroyed = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(ProjectTeamFormationRequest)
    private readonly formationRequestRepo: Repository<ProjectTeamFormationRequest>,
    @InjectRepository(ProjectTeamInvitation)
    private readonly invitationRepo: Repository<ProjectTeamInvitation>,
    @InjectRepository(ProjectTeam)
    private readonly teamRepo: Repository<ProjectTeam>,
    @InjectRepository(ProjectTeamCapacityReservation)
    private readonly reservationRepo: Repository<ProjectTeamCapacityReservation>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly auditService: ProjectTeamsAuditService,
    private readonly metricsService: ProjectTeamsMetricsService,
  ) {
    this.sweepIntervalMs =
      this.configService.get<number>('PROJECT_TEAMS_SWEEPER_INTERVAL_MS') ??
      DEFAULT_SWEEP_INTERVAL_MS;
    this.batchSize =
      this.configService.get<number>('PROJECT_TEAMS_SWEEPER_BATCH_SIZE') ??
      DEFAULT_BATCH_SIZE;
    this.enabled =
      this.configService.get<boolean>('PROJECT_TEAMS_SWEEPER_ENABLED') ?? true;
  }

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('Project teams sweeper disabled via configuration');
      return;
    }
    this.logger.log(
      `Project teams sweeper started (interval=${this.sweepIntervalMs}ms, batchSize=${this.batchSize})`,
    );
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Scheduled entry point. Guarded so overlapping ticks are skipped.
   */
  @Interval('project-teams-sweeper', DEFAULT_SWEEP_INTERVAL_MS)
  async handleInterval(): Promise<void> {
    if (!this.enabled || this.destroyed) {
      return;
    }
    await this.runSweep();
  }

  /**
   * Executes a full sweep cycle. Safe to call concurrently: each transition
   * is conditional, so duplicate work is a no-op.
   */
  async runSweep(): Promise<SweeperRunSummary> {
    const runId = `sweep-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const startedAt = new Date();

    if (this.running) {
      this.logger.debug(`Sweep ${runId} skipped: previous sweep still running`);
      return {
        runId,
        startedAt,
        finishedAt: new Date(),
        expiredFormationRequests: 0,
        expiredInvitations: 0,
        releasedReservations: 0,
        reconciledActivations: 0,
        failures: 0,
      };
    }

    this.running = true;
    const summary: SweeperRunSummary = {
      runId,
      startedAt,
      finishedAt: startedAt,
      expiredFormationRequests: 0,
      expiredInvitations: 0,
      releasedReservations: 0,
      reconciledActivations: 0,
      failures: 0,
    };

    try {
      summary.expiredFormationRequests = await this.expireFormationRequests(runId);
      summary.expiredInvitations = await this.expireInvitations(runId);
      summary.releasedReservations = await this.releaseStaleReservations(runId);
      summary.reconciledActivations = await this.reconcileInterruptedActivations(runId);
    } catch (error) {
      summary.failures += 1;
      this.logger.error(
        `Sweep ${runId} encountered an unexpected error: ${(error as Error).message}`,
      );
      this.metricsService.recordSweeperFailure('unexpected');
    } finally {
      summary.finishedAt = new Date();
      this.running = false;
      this.metricsService.recordSweepDuration(
        summary.finishedAt.getTime() - summary.startedAt.getTime(),
      );
      this.logger.log(
        `Sweep ${runId} complete: expiredRequests=${summary.expiredFormationRequests} ` +
          `expiredInvitations=${summary.expiredInvitations} ` +
          `releasedReservations=${summary.releasedReservations} ` +
          `reconciledActivations=${summary.reconciledActivations} ` +
          `failures=${summary.failures}`,
      );
    }

    return summary;
  }

  /**
   * Expires formation requests whose `expiresAt` has passed while still in a
   * pending/open state. Uses a conditional UPDATE to avoid races.
   */
  private async expireFormationRequests(runId: string): Promise<number> {
    const now = new Date();
    let total = 0;

    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const candidates = await this.formationRequestRepo.find({
        where: {
          status: FormationRequestStatus.PENDING,
          expiresAt: LessThanOrEqual(now),
        },
        take: this.batchSize,
        order: { expiresAt: 'ASC' },
      });

      if (candidates.length === 0) {
        break;
      }

      let batchCount = 0;
      for (const request of candidates) {
        try {
          const result = await this.formationRequestRepo
            .createQueryBuilder()
            .update(ProjectTeamFormationRequest)
            .set({
              status: FormationRequestStatus.EXPIRED,
              expiredAt: now,
            })
            .where('id = :id', { id: request.id })
            .andWhere('status = :expected', {
              expected: FormationRequestStatus.PENDING,
            })
            .andWhere('expiresAt <= :now', { now })
            .execute();

          if (result.affected && result.affected > 0) {
            batchCount += 1;
            this.metricsService.recordFormationRequestExpired();
            await this.auditService.record({
              action: 'project_team.formation_request.expired',
              actorId: null,
              actorType: 'system',
              tenantId: request.tenantId,
              resourceType: 'project_team_formation_request',
              resourceId: request.id,
              metadata: { runId, reason: 'expiry' },
            });
          }
        } catch (error) {
          this.logger.error(
            `Failed to expire formation request ${request.id}: ${(error as Error).message}`,
          );
          this.metricsService.recordSweeperFailure('formation_request_expiry');
        }
      }

      total += batchCount;
      if (candidates.length < this.batchSize) {
        break;
      }
    }

    return total;
  }

  /**
   * Expires invitations whose `expiresAt` has passed while still pending.
   */
  private async expireInvitations(runId: string): Promise<number> {
    const now = new Date();
    let total = 0;

    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const candidates = await this.invitationRepo.find({
        where: {
          status: InvitationStatus.PENDING,
          expiresAt: LessThanOrEqual(now),
        },
        take: this.batchSize,
        order: { expiresAt: 'ASC' },
      });

      if (candidates.length === 0) {
        break;
      }

      let batchCount = 0;
      for (const invitation of candidates) {
        try {
          const result = await this.invitationRepo
            .createQueryBuilder()
            .update(ProjectTeamInvitation)
            .set({
              status: InvitationStatus.EXPIRED,
              expiredAt: now,
            })
            .where('id = :id', { id: invitation.id })
            .andWhere('status = :expected', {
              expected: InvitationStatus.PENDING,
            })
            .andWhere('expiresAt <= :now', { now })
            .execute();

          if (result.affected && result.affected > 0) {
            batchCount += 1;
            this.metricsService.recordInvitationExpired();
            await this.auditService.record({
              action: 'project_team.invitation.expired',
              actorId: null,
              actorType: 'system',
              tenantId: invitation.tenantId,
              resourceType: 'project_team_invitation',
              resourceId: invitation.id,
              metadata: { runId, reason: 'expiry' },
            });
          }
        } catch (error) {
          this.logger.error(
            `Failed to expire invitation ${invitation.id}: ${(error as Error).message}`,
          );
          this.metricsService.recordSweeperFailure('invitation_expiry');
        }
      }

      total += batchCount;
      if (candidates.length < this.batchSize) {
        break;
      }
    }

    return total;
  }

  /**
   * Releases capacity reservations that are still HELD but whose owning team
   * is no longer active (expired, cancelled, or failed activation). Runs in a
   * transaction per reservation to keep reservation + team state consistent.
   */
  private async releaseStaleReservations(runId: string): Promise<number> {
    const now = new Date();
    let total = 0;

    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const candidates = await this.reservationRepo.find({
        where: {
          status: CapacityReservationStatus.HELD,
          expiresAt: LessThanOrEqual(now),
        },
        take: this.batchSize,
        order: { expiresAt: 'ASC' },
      });

      if (candidates.length === 0) {
        break;
      }

      let batchCount = 0;
      for (const reservation of candidates) {
        try {
          const released = await this.dataSource.transaction(async (manager) => {
            const result = await manager
              .createQueryBuilder()
              .update(ProjectTeamCapacityReservation)
              .set({
                status: CapacityReservationStatus.RELEASED,
                releasedAt: now,
                releaseReason: 'expired',
              })
              .where('id = :id', { id: reservation.id })
              .andWhere('status = :expected', {
                expected: CapacityReservationStatus.HELD,
              })
              .andWhere('expiresAt <= :now', { now })
              .execute();

            return result.affected && result.affected > 0;
          });

          if (released) {
            batchCount += 1;
            this.metricsService.recordReservationReleased('expired');
            await this.auditService.record({
              action: 'project_team.capacity_reservation.released',
              actorId: null,
              actorType: 'system',
              tenantId: reservation.tenantId,
              resourceType: 'project_team_capacity_reservation',
              resourceId: reservation.id,
              metadata: { runId, reason: 'expired' },
            });
          }
        } catch (error) {
          this.logger.error(
            `Failed to release reservation ${reservation.id}: ${(error as Error).message}`,
          );
          this.metricsService.recordSweeperFailure('reservation_release');
        }
      }

      total += batchCount;
      if (candidates.length < this.batchSize) {
        break;
      }
    }

    return total;
  }

  /**
   * Reconciles teams stuck in ACTIVATING state (e.g. a crash mid-activation).
   * Any team whose activation lease has expired is transitioned to a terminal
   * state and its held reservations are released. Conditional transitions
   * ensure only one sweeper instance performs the reconciliation.
   */
  private async reconcileInterruptedActivations(runId: string): Promise<number> {
    const now = new Date();
    let total = 0;

    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const candidates = await this.teamRepo.find({
        where: {
          status: ProjectTeamStatus.ACTIVATING,
          activationLeaseExpiresAt: LessThanOrEqual(now),
        },
        take: this.batchSize,
        order: { activationLeaseExpiresAt: 'ASC' },
      });

      if (candidates.length === 0) {
        break;
      }

      let batchCount = 0;
      for (const team of candidates) {
        try {
          const reconciled = await this.dataSource.transaction(async (manager) => {
            const result = await manager
              .createQueryBuilder()
              .update(ProjectTeam)
              .set({
                status: ProjectTeamStatus.ACTIVATION_FAILED,
                activationFailedAt: now,
                activationFailureReason: 'interrupted',
              })
              .where('id = :id', { id: team.id })
              .andWhere('status = :expected', {
                expected: ProjectTeamStatus.ACTIVATING,
              })
              .andWhere('activationLeaseExpiresAt <= :now', { now })
              .execute();

            if (!result.affected || result.affected === 0) {
              return false;
            }

            // Release any reservations held for this team.
            await manager
              .createQueryBuilder()
              .update(ProjectTeamCapacityReservation)
              .set({
                status: CapacityReservationStatus.RELEASED,
                releasedAt: now,
                releaseReason: 'activation_failed',
              })
              .where('teamId = :teamId', { teamId: team.id })
              .andWhere('status = :expected', {
                expected: CapacityReservationStatus.HELD,
              })
              .execute();

            return true;
          });

          if (reconciled) {
            batchCount += 1;
            this.metricsService.recordActivationReconciled('interrupted');
            await this.auditService.record({
              action: 'project_team.activation.reconciled',
              actorId: null,
              actorType: 'system',
              tenantId: team.tenantId,
              resourceType: 'project_team',
              resourceId: team.id,
              metadata: { runId, reason: 'interrupted' },
            });
          }
        } catch (error) {
          this.logger.error(
            `Failed to reconcile activation for team ${team.id}: ${(error as Error).message}`,
          );
          this.metricsService.recordSweeperFailure('activation_reconcile');
        }
      }

      total += batchCount;
      if (candidates.length < this.batchSize) {
        break;
      }
    }

    return total;
  }
}