import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';

import { AccessGuard } from '../auth/guards/access.guard';
import { TenantScopeGuard } from '../auth/guards/tenant-scope.guard';
import { IdempotencyInterceptor } from '../common/interceptors/idempotency.interceptor';
import { IdempotencyKey } from '../common/decorators/idempotency-key.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';

import { TeamMembershipService } from './team-membership.service';
import { JoinTeamDto } from './dto/join-team.dto';
import { LeaveTeamDto } from './dto/leave-team.dto';
import { RemoveMemberDto } from './dto/remove-member.dto';
import { ChangeMemberRoleDto } from './dto/change-member-role.dto';
import { SubstituteMemberDto } from './dto/substitute-member.dto';
import { ScheduleMembershipTransitionDto } from './dto/schedule-membership-transition.dto';
import { ListMembershipsQueryDto } from './dto/list-memberships-query.dto';
import { MembershipView } from './views/membership.view';
import { MembershipHistoryView } from './views/membership-history.view';

/**
 * REST surface for team membership changes (CAPSTONE-047).
 *
 * All routes are deny-by-default: the access guard resolves the caller's
 * permissions for the target team, and the tenant scope guard enforces that
 * the team belongs to the caller's tenant. Mutating routes are idempotent via
 * the `Idempotency-Key` header so retries cannot duplicate membership side
 * effects (notifications, audit records, reservations).
 */
@ApiTags('team-membership')
@ApiBearerAuth()
@ApiHeader({
  name: 'Idempotency-Key',
  description:
    'Client-generated key that makes mutating membership requests safe to retry.',
  required: false,
})
@UseGuards(AccessGuard, TenantScopeGuard)
@Controller({ path: 'teams/:teamId/memberships', version: '1' })
export class TeamMembershipController {
  constructor(private readonly membershipService: TeamMembershipService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({ summary: 'Join a team' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiBody({ type: JoinTeamDto })
  @ApiCreatedResponse({ type: MembershipView })
  async join(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Body() dto: JoinTeamDto,
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Req() request: Request,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.join({
      teamId,
      tenantId: user.tenantId,
      actorId: user.id,
      dto,
      idempotencyKey,
      requestId: request.requestId,
    });
    return MembershipView.fromDomain(membership);
  }

  @Post(':membershipId/leave')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({ summary: 'Leave a team' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiBody({ type: LeaveTeamDto })
  @ApiOkResponse({ type: MembershipView })
  async leave(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: LeaveTeamDto,
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Req() request: Request,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.leave({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
      dto,
      idempotencyKey,
      requestId: request.requestId,
    });
    return MembershipView.fromDomain(membership);
  }

  @Delete(':membershipId')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({ summary: 'Remove a member from a team' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiBody({ type: RemoveMemberDto })
  @ApiOkResponse({ type: MembershipView })
  async remove(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: RemoveMemberDto,
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Req() request: Request,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.remove({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
      dto,
      idempotencyKey,
      requestId: request.requestId,
    });
    return MembershipView.fromDomain(membership);
  }

  @Patch(':membershipId/role')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({ summary: 'Change a member role' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiBody({ type: ChangeMemberRoleDto })
  @ApiOkResponse({ type: MembershipView })
  async changeRole(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: ChangeMemberRoleDto,
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Req() request: Request,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.changeRole({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
      dto,
      idempotencyKey,
      requestId: request.requestId,
    });
    return MembershipView.fromDomain(membership);
  }

  @Post(':membershipId/substitute')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({ summary: 'Substitute a member with another user' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiBody({ type: SubstituteMemberDto })
  @ApiCreatedResponse({ type: MembershipView })
  async substitute(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: SubstituteMemberDto,
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Req() request: Request,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.substitute({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
      dto,
      idempotencyKey,
      requestId: request.requestId,
    });
    return MembershipView.fromDomain(membership);
  }

  @Post(':membershipId/transitions')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({ summary: 'Schedule an effective-dated membership transition' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiBody({ type: ScheduleMembershipTransitionDto })
  @ApiCreatedResponse({ type: MembershipView })
  async scheduleTransition(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() dto: ScheduleMembershipTransitionDto,
    @CurrentUser() user: AuthenticatedUser,
    @IdempotencyKey() idempotencyKey: string | undefined,
    @Req() request: Request,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.scheduleTransition({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
      dto,
      idempotencyKey,
      requestId: request.requestId,
    });
    return MembershipView.fromDomain(membership);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List team memberships' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'role', required: false })
  @ApiQuery({ name: 'effectiveAt', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: [MembershipView] })
  async list(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Query() query: ListMembershipsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ items: MembershipView[]; nextCursor: string | null }> {
    const result = await this.membershipService.list({
      teamId,
      tenantId: user.tenantId,
      actorId: user.id,
      query,
    });
    return {
      items: result.items.map((membership) => MembershipView.fromDomain(membership)),
      nextCursor: result.nextCursor ?? null,
    };
  }

  @Get(':membershipId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a single team membership' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiOkResponse({ type: MembershipView })
  async getOne(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MembershipView> {
    const membership = await this.membershipService.getOne({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
    });
    return MembershipView.fromDomain(membership);
  }

  @Get(':membershipId/history')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get membership change history' })
  @ApiParam({ name: 'teamId', format: 'uuid' })
  @ApiParam({ name: 'membershipId', format: 'uuid' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: [MembershipHistoryView] })
  async history(
    @Param('teamId', new ParseUUIDPipe()) teamId: string,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Query() query: ListMembershipsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ items: MembershipHistoryView[]; nextCursor: string | null }> {
    const result = await this.membershipService.history({
      teamId,
      membershipId,
      tenantId: user.tenantId,
      actorId: user.id,
      query,
    });
    return {
      items: result.items.map((entry) => MembershipHistoryView.fromDomain(entry)),
      nextCursor: result.nextCursor ?? null,
    };
  }
}