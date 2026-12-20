import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';

import { CapstoneProposalService } from './capstone-proposal.service';
import { ProposalWorkloadService } from './proposal-workload.service';
import { SubmitProposalDto } from './dto/submit-proposal.dto';
import { WithdrawProposalDto } from './dto/withdraw-proposal.dto';
import { ResubmitProposalDto } from './dto/resubmit-proposal.dto';
import { ProposalHistoryQueryDto } from './dto/proposal-history-query.dto';
import { ParticipantWorkloadQueryDto } from './dto/participant-workload-query.dto';
import { SubmitProposalResponseDto } from './dto/submit-proposal-response.dto';
import { WithdrawProposalResponseDto } from './dto/withdraw-proposal-response.dto';
import { ResubmitProposalResponseDto } from './dto/resubmit-proposal-response.dto';
import { ProposalHistoryResponseDto } from './dto/proposal-history-response.dto';
import { ParticipantWorkloadResponseDto } from './dto/participant-workload-response.dto';

/**
 * Capstone proposal workspace endpoints (CAPSTONE-038, CAPSTONE-039,
 * CAPSTONE-040, CAPSTONE-046).
 *
 * Privacy boundary: proposal bodies, research content, identity documents,
 * safety reports and financial details are never written to logs or audit
 * records. Audit entries carry identifiers, actor ids, tenant ids, state
 * transitions and stable error codes only.
 *
 * Authorization is deny-by-default: every route declares an explicit role
 * set and is additionally tenant-scoped via the `:tenantId` path parameter,
 * which is validated against the authenticated user's tenant membership.
 */
@ApiTags('capstone-proposals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('capstone-proposals/tenants/:tenantId')
export class CapstoneProposalController {
  constructor(
    private readonly proposalService: CapstoneProposalService,
    private readonly workloadService: ProposalWorkloadService,
  ) {}

  /**
   * CAPSTONE-038 — Submit proposals atomically.
   *
   * Freezes the accepted form and call versions, validates every requirement,
   * prevents duplicate active submissions and records replay-safe intent.
   * Requires an `Idempotency-Key` header; replays with the same key and the
   * same payload return the original result, replays with a different payload
   * are rejected with `IDEMPOTENCY_KEY_CONFLICT`.
   */
  @Post('proposals')
  @HttpCode(HttpStatus.CREATED)
  @Roles('STUDENT', 'TEAM_LEAD', 'ADVISOR', 'TENANT_ADMIN')
  @ApiOperation({
    summary: 'Submit a capstone proposal atomically',
    description:
      'Validates all proposal requirements, freezes the accepted form and call versions, ' +
      'rejects duplicate active submissions and records replay-safe intent. ' +
      'Private proposal content is never logged or persisted to audit records.',
  })
  @ApiParam({ name: 'tenantId', description: 'Tenant identifier (UUID)', format: 'uuid' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Client-generated idempotency key. Replays with the same key and payload return the ' +
      'original response; replays with a different payload fail with IDEMPOTENCY_KEY_CONFLICT.',
  })
  @ApiBody({ type: SubmitProposalDto })
  @ApiResponse({
    status: 201,
    description: 'Proposal submitted',
    type: SubmitProposalResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input. Stable error codes: VALIDATION_FAILED, FORM_VERSION_STALE, ' +
      'CALL_VERSION_STALE, REQUIREMENT_UNSATISFIED, IDEMPOTENCY_KEY_MISSING.',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthenticated. Stable error code: UNAUTHENTICATED.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Denied by default. Stable error codes: FORBIDDEN_ROLE, TENANT_ACCESS_DENIED, ' +
      'PARTICIPANT_NOT_IN_TENANT.',
  })
  @ApiResponse({
    status: 404,
    description: 'Referenced call or participant not found. Stable error code: RESOURCE_NOT_FOUND.',
  })
  @ApiResponse({
    status: 409,
    description:
      'Conflict. Stable error codes: DUPLICATE_ACTIVE_SUBMISSION, IDEMPOTENCY_KEY_CONFLICT, ' +
      'WORKLOAD_LIMIT_EXCEEDED, SUPERVISION_CAPACITY_EXCEEDED, TEAM_SIZE_LIMIT_EXCEEDED.',
  })
  @ApiResponse({
    status: 422,
    description:
      'Policy rejection. Stable error codes: SUBMISSION_WINDOW_CLOSED, ' +
      'PARTICIPANT_INELIGIBLE, CONSENT_REQUIRED.',
  })
  @ApiResponse({
    status: 503,
    description:
      'Dependency unavailable. Stable error codes: DEPENDENCY_UNAVAILABLE, ' +
      'IDEMPOTENCY_STORE_UNAVAILABLE.',
  })
  async submitProposal(
    @Param('tenantId', new ParseUUIDPipe({ version: '4' })) tenantId: string,
    @Body() dto: SubmitProposalDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<SubmitProposalResponseDto> {
    const idempotencyKey = this.extractIdempotencyKey(request);

    return this.proposalService.submitProposal({
      tenantId,
      actorId: user.id,
      actorRoles: user.roles,
      actorTenantIds: user.tenantIds,
      idempotencyKey,
      payload: dto,
    });
  }

  /**
   * CAPSTONE-039 — Withdraw a proposal before the configured cutoff.
   *
   * Withdrawal is idempotent: repeating the request for an already-withdrawn
   * proposal returns the current withdrawn state without creating a second
   * transition or notification.
   */
  @Post('proposals/:proposalId/withdraw')
  @HttpCode(HttpStatus.OK)
  @Roles('STUDENT', 'TEAM_LEAD', 'ADVISOR', 'TENANT_ADMIN')
  @ApiOperation({
    summary: 'Withdraw a proposal before the configured cutoff',
    description:
      'Withdraws a submitted proposal when policy permits. Idempotent for repeated ' +
      'requests. Does not copy stale consent or decisions to any linked resubmission.',
  })
  @ApiParam({ name: 'tenantId', description: 'Tenant identifier (UUID)', format: 'uuid' })
  @ApiParam({ name: 'proposalId', description: 'Proposal identifier (UUID)', format: 'uuid' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional idempotency key for safe client retries.',
  })
  @ApiBody({ type: WithdrawProposalDto })
  @ApiResponse({
    status: 200,
    description: 'Proposal withdrawn (or already withdrawn)',
    type: WithdrawProposalResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input. Stable error code: VALIDATION_FAILED.',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthenticated. Stable error code: UNAUTHENTICATED.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Denied by default. Stable error codes: FORBIDDEN_ROLE, TENANT_ACCESS_DENIED, ' +
      'NOT_PROPOSAL_OWNER.',
  })
  @ApiResponse({
    status: 404,
    description: 'Proposal not found in tenant. Stable error code: RESOURCE_NOT_FOUND.',
  })
  @ApiResponse({
    status: 409,
    description:
      'Stale transition. Stable error codes: INVALID_STATE_TRANSITION, ' +
      'PROPOSAL_ALREADY_DECIDED, IDEMPOTENCY_KEY_CONFLICT.',
  })
  @ApiResponse({
    status: 422,
    description:
      'Policy rejection. Stable error codes: WITHDRAWAL_CUTOFF_PASSED, ' +
      'WITHDRAWAL_NOT_PERMITTED.',
  })
  async withdrawProposal(
    @Param('tenantId', new ParseUUIDPipe({ version: '4' })) tenantId: string,
    @Param('proposalId', new ParseUUIDPipe({ version: '4' })) proposalId: string,
    @Body() dto: WithdrawProposalDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<WithdrawProposalResponseDto> {
    const idempotencyKey = this.extractIdempotencyKey(request, false);

    return this.proposalService.withdrawProposal({
      tenantId,
      proposalId,
      actorId: user.id,
      actorRoles: user.roles,
      actorTenantIds: user.tenantIds,
      idempotencyKey,
      reason: dto.reason,
    });
  }

  /**
   * CAPSTONE-039 — Resubmit a withdrawn proposal as a linked revision.
   *
   * Only permitted when policy allows resubmission. Stale consent, prior
   * decisions and prior reviewer assignments are never copied; the new
   * submission must re-satisfy every requirement.
   */
  @Post('proposals/:proposalId/resubmit')
  @HttpCode(HttpStatus.CREATED)
  @Roles('STUDENT', 'TEAM_LEAD', 'ADVISOR', 'TENANT_ADMIN')
  @ApiOperation({
    summary: 'Resubmit a withdrawn proposal as a linked revision',
    description:
      'Creates a linked resubmission only when policy permits. Stale consent, decisions ' +
      'and assignments are not copied; all requirements are re-validated.',
  })
  @ApiParam({ name: 'tenantId', description: 'Tenant identifier (UUID)', format: 'uuid' })
  @ApiParam({
    name: 'proposalId',
    description: 'Identifier of the withdrawn proposal being resubmitted (UUID)',
    format: 'uuid',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Client-generated idempotency key. Replays with the same key and payload return the ' +
      'original response; replays with a different payload fail with IDEMPOTENCY_KEY_CONFLICT.',
  })
  @ApiBody({ type: ResubmitProposalDto })
  @ApiResponse({
    status: 201,
    description: 'Linked resubmission created',
    type: ResubmitProposalResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid input. Stable error codes: VALIDATION_FAILED, FORM_VERSION_STALE, ' +
      'CALL_VERSION_STALE, REQUIREMENT_UNSATISFIED, IDEMPOTENCY_KEY_MISSING.',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthenticated. Stable error code: UNAUTHENTICATED.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Denied by default. Stable error codes: FORBIDDEN_ROLE, TENANT_ACCESS_DENIED, ' +
      'NOT_PROPOSAL_OWNER.',
  })
  @ApiResponse({
    status: 404,
    description: 'Proposal not found in tenant. Stable error code: RESOURCE_NOT_FOUND.',
  })
  @ApiResponse({
    status: 409,
    description:
      'Conflict. Stable error codes: DUPLICATE_ACTIVE_SUBMISSION, IDEMPOTENCY_KEY_CONFLICT, ' +
      'WORKLOAD_LIMIT_EXCEEDED, SUPERVISION_CAPACITY_EXCEEDED, TEAM_SIZE_LIMIT_EXCEEDED.',
  })
  @ApiResponse({
    status: 422,
    description:
      'Policy rejection. Stable error codes: RESUBMISSION_NOT_PERMITTED, ' +
      'RESUBMISSION_WINDOW_CLOSED, CONSENT_REQUIRED, INVALID_STATE_TRANSITION.',
  })
  async resubmitProposal(
    @Param('tenantId', new ParseUUIDPipe({ version: '4' })) tenantId: string,
    @Param('proposalId', new ParseUUIDPipe({ version: '4' })) proposalId: string,
    @Body() dto: ResubmitProposalDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<ResubmitProposalResponseDto> {
    const idempotencyKey = this.extractIdempotencyKey(request);

    return this.proposalService.resubmitProposal({
      tenantId,
      proposalId,
      actorId: user.id,
      actorRoles: user.roles,
      actorTenantIds: user.tenantIds,
      idempotencyKey,
      payload: dto,
    });
  }

  /**
   * CAPSTONE-040 — Proposal history and status timeline.
   *
   * Returns permission-filtered revisions, submissions, assignments,
   * decisions, requests and deadlines in stable chronological order.
   * Entries the caller is not entitled to see are omitted rather than
   * redacted, and no private payloads are included in the response.
   */
  @Get('proposals/:proposalId/history')
  @Roles('STUDENT', 'TEAM_LEAD', 'ADVISOR', 'REVIEWER', 'TENANT_ADMIN', 'AUDITOR')
  @ApiOperation({
    summary: 'Get the permission-filtered proposal history and status timeline',
    description:
      'Returns revisions, submissions, assignments, decisions, requests and deadlines in ' +
      'stable chronological order. Entries are filtered by the caller\'s permissions; ' +
      'private proposal, research, identity, safety and financial content is excluded.',
  })
  @ApiParam({ name: 'tenantId', description: 'Tenant identifier (UUID)', format: 'uuid' })
  @ApiParam({ name: 'proposalId', description: 'Proposal identifier (UUID)', format: 'uuid' })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'Opaque pagination cursor returned by a previous page.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum number of timeline entries to return (1-100, default 25).',
  })
  @ApiQuery({
    name: 'types',
    required: false,
    description:
      'Comma-separated filter of timeline entry types ' +
      '(REVISION,SUBMISSION,WITHDRAWAL,RESUBMISSION,ASSIGNMENT,DECISION,REQUEST,DEADLINE).',
  })
  @ApiResponse({
    status: 200,
    description: 'Chronological, permission-filtered timeline page',
    type: ProposalHistoryResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid query. Stable error codes: VALIDATION_FAILED, INVALID_CURSOR.',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthenticated. Stable error code: UNAUTHENTICATED.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Denied by default. Stable error codes: FORBIDDEN_ROLE, TENANT_ACCESS_DENIED, ' +
      'NOT_PROPOSAL_PARTICIPANT.',
  })
  @ApiResponse({
    status: 404,
    description: 'Proposal not found in tenant. Stable error code: RESOURCE_NOT_FOUND.',
  })
  async getProposalHistory(
    @Param('tenantId', new ParseUUIDPipe({ version: '4' })) tenantId: string,
    @Param('proposalId', new ParseUUIDPipe({ version: '4' })) proposalId: string,
    @Query() query: ProposalHistoryQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProposalHistoryResponseDto> {
    return this.proposalService.getProposalHistory({
      tenantId,
      proposalId,
      actorId: user.id,
      actorRoles: user.roles,
      actorTenantIds: user.tenantIds,
      cursor: query.cursor,
      limit: query.limit,
      types: query.types,
    });
  }

  /**
   * CAPSTONE-046 — Participant workload limits.
   *
   * Applies concurrent-project, weekly-time, academic-period, team-size and
   * supervision-capacity limits, including pending reservations. Returns the
   * evaluated limits and remaining capacity so callers can act before
   * attempting a submission.
   */
  @Get('participants/:participantId/workload')
  @Roles('STUDENT', 'TEAM_LEAD', 'ADVISOR', 'TENANT_ADMIN', 'AUDITOR')
  @ApiOperation({
    summary: 'Evaluate participant workload limits',
    description:
      'Evaluates concurrent-project, weekly-time, academic-period, team-size and ' +
      'supervision-capacity limits including pending reservations. Returns stable ' +
      'limit codes and remaining capacity. No private proposal content is returned.',
  })
  @ApiParam({ name: 'tenantId', description: 'Tenant identifier (UUID)', format: 'uuid' })
  @ApiParam({
    name: 'participantId',
    description: 'Participant identifier (UUID)',
    format: 'uuid',
  })
  @ApiQuery({
    name: 'academicPeriodId',
    required: false,
    description: 'Academic period to evaluate against; defaults to the active period.',
  })
  @ApiQuery({
    name: 'includePending',
    required: false,
    description: 'Include pending reservations in the evaluation (default true).',
  })
  @ApiResponse({
    status: 200,
    description: 'Evaluated workload limits and remaining capacity',
    type: ParticipantWorkloadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid query. Stable error code: VALIDATION_FAILED.',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthenticated. Stable error code: UNAUTHENTICATED.',
  })
  @ApiResponse({
    status: 403,
    description:
      'Denied by default. Stable error codes: FORBIDDEN_ROLE, TENANT_ACCESS_DENIED, ' +
      'PARTICIPANT_NOT_IN_TENANT.',
  })
  @ApiResponse({
    status: 404,
    description: 'Participant not found in tenant. Stable error code: RESOURCE_NOT_FOUND.',
  })
  @ApiResponse({
    status: 503,
    description: 'Dependency unavailable. Stable error code: DEPENDENCY_UNAVAILABLE.',
  })
  async getParticipantWorkload(
    @Param('tenantId', new ParseUUIDPipe({ version: '4' })) tenantId: string,
    @Param('participantId', new ParseUUIDPipe({ version: '4' })) participantId: string,
    @Query() query: ParticipantWorkloadQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ParticipantWorkloadResponseDto> {
    return this.workloadService.evaluateParticipantWorkload({
      tenantId,
      participantId,
      actorId: user.id,
      actorRoles: user.roles,
      actorTenantIds: user.tenantIds,
      academicPeriodId: query.academicPeriodId,
      includePending: query.includePending ?? true,
    });
  }

  /**
   * Extracts the idempotency key from request headers.
   *
   * The key is treated as an opaque client token. It is never logged and is
   * only persisted in hashed form by the idempotency store.
   */
  private extractIdempotencyKey(request: Request, required = true): string | undefined {
    const raw = request.headers['idempotency-key'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const trimmed = typeof value === 'string' ? value.trim() : '';

    if (!trimmed) {
      if (required) {
        // Thrown lazily by the service so the error carries the stable code
        // IDEMPOTENCY_KEY_MISSING and is mapped by the global exception filter.
        return undefined;
      }
      return undefined;
    }

    return trimmed;
  }
}