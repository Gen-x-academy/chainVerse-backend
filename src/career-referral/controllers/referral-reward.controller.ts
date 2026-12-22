import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuditActor } from '../../common/audit/audit-context';
import { AuditContext } from '../../common/audit/audit-context';
import {
  ConfirmPlacementDto,
  ListRewardsQueryDto,
  OpenDisputeDto,
  RecordConditionsMetDto,
  RefundRewardDto,
  ReleaseRewardDto,
  ReserveReferralRewardDto,
  ResolveDisputeDto,
  UpsertRewardProgrammeDto,
} from '../dto/referral-reward.dto';
import { ReferralRewardService } from '../services/referral-reward.service';

@ApiTags('Career Referral Rewards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('organizations/:organizationId/employers/:employerId/referral-rewards')
export class ReferralRewardController {
  constructor(private readonly service: ReferralRewardService) {}

  // ── Programme ──────────────────────────────────────────────────────────────

  @Put('programme')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create or update the referral reward programme for an employer' })
  @ApiResponse({ status: 200, description: 'Programme upserted successfully' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async upsertProgramme(
    @Param('organizationId') organizationId: string,
    @Param('employerId') employerId: string,
    @Body() dto: UpsertRewardProgrammeDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.upsertProgramme(organizationId, employerId, dto, actor);
  }

  @Get('programme')
  @ApiOperation({ summary: 'Get the active referral reward programme for an employer' })
  async getProgramme(
    @Param('organizationId') organizationId: string,
    @Param('employerId') employerId: string,
  ) {
    return this.service.getActiveProgramme(organizationId, employerId);
  }

  // ── Rewards ────────────────────────────────────────────────────────────────

  @Get()
  @ApiOperation({ summary: 'List referral rewards for an employer' })
  async list(
    @Param('organizationId') organizationId: string,
    @Param('employerId') employerId: string,
    @Query() query: ListRewardsQueryDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.list(organizationId, employerId, query, actor);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Reserve a referral reward after a verified referral' })
  @ApiResponse({ status: 201, description: 'Reward reserved' })
  @ApiResponse({ status: 409, description: 'Duplicate reservation or idempotency conflict' })
  async reserve(
    @Param('organizationId') organizationId: string,
    @Param('employerId') employerId: string,
    @Body() dto: ReserveReferralRewardDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.reserve(organizationId, employerId, dto, actor);
  }

  @Get(':rewardId')
  @ApiOperation({ summary: 'Get a single referral reward' })
  @ApiParam({ name: 'rewardId', description: 'Reward document id' })
  async getOne(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.getOne(organizationId, rewardId, actor);
  }

  @Post(':rewardId/confirm-placement')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record that a placement has been confirmed (starts retention clock)' })
  async confirmPlacement(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @Body() dto: ConfirmPlacementDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.confirmPlacement(organizationId, rewardId, dto, actor);
  }

  @Post(':rewardId/conditions-met')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record that placement + retention conditions have been met' })
  async recordConditionsMet(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @Body() dto: RecordConditionsMetDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.recordConditionsMet(organizationId, rewardId, dto, actor);
  }

  @Post(':rewardId/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Settle the reward — release net amount to referee after challenge window closes',
  })
  @ApiResponse({ status: 422, description: 'Challenge window still open or conditions not met' })
  async release(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @Body() dto: ReleaseRewardDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.release(organizationId, rewardId, dto, actor);
  }

  @Post(':rewardId/dispute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Open a dispute on this reward (freezes settlement)' })
  async openDispute(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @Body() dto: OpenDisputeDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.openDispute(organizationId, rewardId, dto, actor);
  }

  @Post(':rewardId/dispute/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve an open dispute' })
  async resolveDispute(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @Body() dto: ResolveDisputeDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.resolveDispute(organizationId, rewardId, dto, actor);
  }

  @Post(':rewardId/refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refund the reserved amount to the payer (e.g. placement cancelled)' })
  async refund(
    @Param('organizationId') organizationId: string,
    @Param('rewardId') rewardId: string,
    @Body() dto: RefundRewardDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.refund(organizationId, rewardId, dto, actor);
  }
}
