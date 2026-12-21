import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CharterAmendmentsService } from './charter-amendments.service';
import { CharterAmendmentsActor } from './charter-amendments.types';
import {
  DecideCharterAmendmentDto,
  ProposeCharterAmendmentDto,
  RegisterActiveCharterDto,
} from './dto/charter-amendments.dto';

@ApiTags('Project Charter Amendments')
@ApiBearerAuth('access-token')
@ApiParam({ name: 'tenantId', description: 'Tenant that owns the charter' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.MODERATOR, Role.TUTOR, Role.STUDENT)
@Controller('charter-amendments/tenants/:tenantId')
export class CharterAmendmentsController {
  constructor(private readonly service: CharterAmendmentsService) {}

  @Post('charters/:charterId/register')
  @ApiOperation({
    summary: 'Register the active charter head for amendments (CAPSTONE-052)',
    description:
      'Platform admins/moderators register the version in force and charter membership; ' +
      'afterwards the owner may refresh membership. The version only moves when an amendment takes effect.',
  })
  @ApiParam({ name: 'charterId' })
  @ApiResponse({ status: 201, description: 'Active charter registered' })
  @ApiResponse({ status: 403, description: 'AUTH_INSUFFICIENT_PERMISSIONS' })
  @ApiResponse({ status: 409, description: 'BIZ_CHARTER_AMENDMENT_STALE_BASE' })
  register(
    @Param('tenantId') tenantId: string,
    @Param('charterId') charterId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() body: RegisterActiveCharterDto,
  ) {
    return this.service.registerActiveCharter(
      this.actor(tenantId, user),
      tenantId,
      charterId,
      body,
    );
  }

  @Post('charters/:charterId/amendments')
  @ApiOperation({
    summary:
      'Propose a versioned amendment to an active charter (CAPSTONE-052)',
    description:
      'Charter owners/approvers propose section changes against the version in force, with ' +
      'required approvers and an effective date. The response includes the impact preview.',
  })
  @ApiParam({ name: 'charterId' })
  @ApiResponse({ status: 201, description: 'Amendment proposed' })
  @ApiResponse({
    status: 400,
    description: 'VAL_INVALID_INPUT | VAL_CHARTER_AMENDMENT_EFFECTIVE_DATE',
  })
  @ApiResponse({
    status: 403,
    description:
      'AUTH_INSUFFICIENT_PERMISSIONS | BIZ_CHARTER_AMENDMENT_SELF_APPROVAL',
  })
  @ApiResponse({ status: 404, description: 'RES_CHARTER_AMENDMENT_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description:
      'BIZ_CHARTER_AMENDMENT_STALE_BASE | BIZ_CHARTER_AMENDMENT_SECTION_CONFLICT | BIZ_IDEMPOTENCY_KEY_REUSED',
  })
  propose(
    @Param('tenantId') tenantId: string,
    @Param('charterId') charterId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() body: ProposeCharterAmendmentDto,
  ) {
    return this.service.proposeAmendment(
      this.actor(tenantId, user),
      tenantId,
      charterId,
      body,
    );
  }

  @Get('charters/:charterId/amendments')
  @ApiOperation({ summary: 'List amendments for a charter (field-minimised)' })
  @ApiParam({ name: 'charterId' })
  @ApiResponse({ status: 404, description: 'RES_CHARTER_AMENDMENT_NOT_FOUND' })
  list(
    @Param('tenantId') tenantId: string,
    @Param('charterId') charterId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.listAmendments(
      this.actor(tenantId, user),
      tenantId,
      charterId,
    );
  }

  @Get('charters/:charterId/versions')
  @ApiOperation({
    summary: 'List immutable charter version snapshots created by amendments',
  })
  @ApiParam({ name: 'charterId' })
  @ApiResponse({ status: 404, description: 'RES_CHARTER_AMENDMENT_NOT_FOUND' })
  versions(
    @Param('tenantId') tenantId: string,
    @Param('charterId') charterId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.listVersions(
      this.actor(tenantId, user),
      tenantId,
      charterId,
    );
  }

  @Get('amendments/:amendmentId')
  @ApiOperation({ summary: 'Get one amendment (visibility applies)' })
  @ApiParam({ name: 'amendmentId' })
  @ApiResponse({ status: 404, description: 'RES_CHARTER_AMENDMENT_NOT_FOUND' })
  get(
    @Param('tenantId') tenantId: string,
    @Param('amendmentId') amendmentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.getAmendment(
      this.actor(tenantId, user),
      tenantId,
      amendmentId,
    );
  }

  @Post('amendments/:amendmentId/approve')
  @ApiOperation({
    summary: 'Approve an amendment as a required approver',
    description:
      'When every required approver has approved, the amendment becomes approved and may ' +
      'take effect on its effective date. The proposer may not approve.',
  })
  @ApiParam({ name: 'amendmentId' })
  @ApiResponse({ status: 201, description: 'Approval recorded' })
  @ApiResponse({
    status: 403,
    description:
      'AUTH_INSUFFICIENT_PERMISSIONS | BIZ_CHARTER_AMENDMENT_SELF_APPROVAL',
  })
  @ApiResponse({
    status: 409,
    description:
      'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION | BIZ_CHARTER_AMENDMENT_ALREADY_DECIDED | BIZ_CHARTER_AMENDMENT_STALE_REVISION',
  })
  approve(
    @Param('tenantId') tenantId: string,
    @Param('amendmentId') amendmentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() body: DecideCharterAmendmentDto,
  ) {
    return this.service.approveAmendment(
      this.actor(tenantId, user),
      tenantId,
      amendmentId,
      body,
    );
  }

  @Post('amendments/:amendmentId/reject')
  @ApiOperation({ summary: 'Reject an amendment as a required approver' })
  @ApiParam({ name: 'amendmentId' })
  @ApiResponse({ status: 201, description: 'Amendment rejected' })
  @ApiResponse({
    status: 409,
    description: 'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION',
  })
  reject(
    @Param('tenantId') tenantId: string,
    @Param('amendmentId') amendmentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() body: DecideCharterAmendmentDto,
  ) {
    return this.service.rejectAmendment(
      this.actor(tenantId, user),
      tenantId,
      amendmentId,
      body,
    );
  }

  @Post('amendments/:amendmentId/withdraw')
  @ApiOperation({ summary: 'Withdraw an open amendment (proposer/owner)' })
  @ApiParam({ name: 'amendmentId' })
  @ApiResponse({ status: 201, description: 'Amendment withdrawn' })
  @ApiResponse({
    status: 409,
    description: 'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION',
  })
  withdraw(
    @Param('tenantId') tenantId: string,
    @Param('amendmentId') amendmentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() body: DecideCharterAmendmentDto,
  ) {
    return this.service.withdrawAmendment(
      this.actor(tenantId, user),
      tenantId,
      amendmentId,
      body,
    );
  }

  @Post('amendments/:amendmentId/activate')
  @ApiOperation({
    summary: 'Make an approved amendment effective',
    description:
      'On/after the effective date, creates the immutable next charter version snapshot, ' +
      'moves the version in force, and supersedes other open amendments.',
  })
  @ApiParam({ name: 'amendmentId' })
  @ApiResponse({ status: 201, description: 'Amendment effective' })
  @ApiResponse({
    status: 409,
    description:
      'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION | BIZ_CHARTER_AMENDMENT_STALE_BASE',
  })
  @ApiResponse({
    status: 422,
    description: 'BIZ_CHARTER_AMENDMENT_NOT_YET_EFFECTIVE',
  })
  activate(
    @Param('tenantId') tenantId: string,
    @Param('amendmentId') amendmentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() body: DecideCharterAmendmentDto,
  ) {
    return this.service.activateAmendment(
      this.actor(tenantId, user),
      tenantId,
      amendmentId,
      body,
    );
  }

  @Get('audit')
  @ApiOperation({ summary: 'Read amendment audit metadata (admin/moderator)' })
  @ApiResponse({ status: 403, description: 'AUTH_INSUFFICIENT_PERMISSIONS' })
  audit(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.getAudit(this.actor(tenantId, user), tenantId);
  }

  private actor(
    tenantId: string,
    user: Record<string, unknown> | undefined,
  ): CharterAmendmentsActor | undefined {
    if (!user) return undefined;
    return {
      actorId: typeof user['sub'] === 'string' ? user['sub'] : '',
      tenantId,
      roles: typeof user['role'] === 'string' ? [user['role']] : [],
    };
  }
}
