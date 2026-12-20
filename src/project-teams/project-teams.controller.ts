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
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { TenantGuard } from '../common/guards/tenant.guard';
import { AuditInterceptor } from '../common/interceptors/audit.interceptor';
import { IdempotencyInterceptor } from '../common/interceptors/idempotency.interceptor';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { ProjectTeamsService } from './project-teams.service';
import { CreateTeamFormationRequestDto } from './dto/create-team-formation-request.dto';
import { ListTeamFormationRequestsQueryDto } from './dto/list-team-formation-requests-query.dto';
import { TeamFormationRequestResponseDto } from './dto/team-formation-request-response.dto';
import { CreateTeamInvitationDto } from './dto/create-team-invitation.dto';
import { TeamInvitationResponseDto } from './dto/team-invitation-response.dto';
import { AcceptTeamInvitationDto } from './dto/accept-team-invitation.dto';
import { RevokeTeamInvitationDto } from './dto/revoke-team-invitation.dto';
import { SubmitAcceptanceDecisionDto } from './dto/submit-acceptance-decision.dto';
import { AcceptanceDecisionResponseDto } from './dto/acceptance-decision-response.dto';
import { ActivateTeamDto } from './dto/activate-team.dto';
import { TeamActivationResponseDto } from './dto/team-activation-response.dto';
import { CreateProjectRoleDto } from './dto/create-project-role.dto';
import { UpdateProjectRoleDto } from './dto/update-project-role.dto';
import { ProjectRoleResponseDto } from './dto/project-role-response.dto';
import { AssignProjectRoleDto } from './dto/assign-project-role.dto';
import { ProjectRoleAssignmentResponseDto } from './dto/project-role-assignment-response.dto';
import { PaginatedResponseDto } from '../common/dto/paginated-response.dto';

/**
 * HTTP surface for the capstone / research-project Teams track.
 *
 * Covers:
 *  - CAPSTONE-041: project team formation requests
 *  - CAPSTONE-042: scoped team invitations
 *  - CAPSTONE-043: mutual team acceptance and activation
 *  - CAPSTONE-044: project role definitions and assignments
 *
 * Authorization is deny-by-default: every route is protected by the JWT guard,
 * tenant boundary guard and role guard. Responses are projected through
 * privacy-safe DTOs that omit private proposal, research, identity, safety and
 * financial payloads.
 */
@ApiTags('project-teams')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@UseInterceptors(AuditInterceptor, IdempotencyInterceptor)
@Controller('project-teams')
export class ProjectTeamsController {
  constructor(private readonly projectTeamsService: ProjectTeamsService) {}

  // ---------------------------------------------------------------------------
  // CAPSTONE-041 — Team formation requests
  // ---------------------------------------------------------------------------

  @Post('formation-requests')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a project team formation request',
    description:
      'Eligible participants propose a team with requested roles, skill coverage, project linkage, expiry and initiator. ' +
      'Idempotent on the Idempotency-Key header.',
  })
  @ApiBody({ type: CreateTeamFormationRequestDto })
  @ApiCreatedResponse({ type: TeamFormationRequestResponseDto })
  async createFormationRequest(
    @Body() dto: CreateTeamFormationRequestDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<TeamFormationRequestResponseDto> {
    return this.projectTeamsService.createFormationRequest(dto, user, request);
  }

  @Get('formation-requests')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin', 'auditor')
  @ApiOperation({
    summary: 'List project team formation requests',
    description:
      'Lists formation requests visible within the caller tenant. Private proposal and research content is never returned.',
  })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ type: PaginatedResponseDto<TeamFormationRequestResponseDto> })
  async listFormationRequests(
    @Query() query: ListTeamFormationRequestsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedResponseDto<TeamFormationRequestResponseDto>> {
    return this.projectTeamsService.listFormationRequests(query, user);
  }

  @Get('formation-requests/:id')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin', 'auditor')
  @ApiOperation({ summary: 'Get a project team formation request' })
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiOkResponse({ type: TeamFormationRequestResponseDto })
  async getFormationRequest(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamFormationRequestResponseDto> {
    return this.projectTeamsService.getFormationRequest(id, user);
  }

  // ---------------------------------------------------------------------------
  // CAPSTONE-042 — Team invitations
  // ---------------------------------------------------------------------------

  @Post('formation-requests/:id/invitations')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Invite a participant to a project team',
    description:
      'Sends a scoped invitation with intended role, terms, expiry and privacy-safe project context. ' +
      'Idempotent on the Idempotency-Key header.',
  })
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: CreateTeamInvitationDto })
  @ApiCreatedResponse({ type: TeamInvitationResponseDto })
  async createInvitation(
    @Param('id', new ParseUUIDPipe({ version: '4' })) formationRequestId: string,
    @Body() dto: CreateTeamInvitationDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<TeamInvitationResponseDto> {
    return this.projectTeamsService.createInvitation(formationRequestId, dto, user, request);
  }

  @Get('invitations')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin', 'auditor')
  @ApiOperation({ summary: 'List team invitations visible to the caller' })
  @ApiQuery({ name: 'formationRequestId', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ type: PaginatedResponseDto<TeamInvitationResponseDto> })
  async listInvitations(
    @Query() query: ListTeamFormationRequestsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedResponseDto<TeamInvitationResponseDto>> {
    return this.projectTeamsService.listInvitations(query, user);
  }

  @Post('invitations/:invitationId/accept')
  @Roles('student', 'researcher', 'supervisor', 'project-owner')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept a team invitation',
    description:
      'Accepts a scoped invitation for the current term. Rejects expired, revoked or already-decided invitations with stable error codes.',
  })
  @ApiParam({ name: 'invitationId', type: String, format: 'uuid' })
  @ApiBody({ type: AcceptTeamInvitationDto })
  @ApiOkResponse({ type: TeamInvitationResponseDto })
  async acceptInvitation(
    @Param('invitationId', new ParseUUIDPipe({ version: '4' })) invitationId: string,
    @Body() dto: AcceptTeamInvitationDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<TeamInvitationResponseDto> {
    return this.projectTeamsService.acceptInvitation(invitationId, dto, user, request);
  }

  @Post('invitations/:invitationId/revoke')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a team invitation' })
  @ApiParam({ name: 'invitationId', type: String, format: 'uuid' })
  @ApiBody({ type: RevokeTeamInvitationDto })
  @ApiOkResponse({ type: TeamInvitationResponseDto })
  async revokeInvitation(
    @Param('invitationId', new ParseUUIDPipe({ version: '4' })) invitationId: string,
    @Body() dto: RevokeTeamInvitationDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<TeamInvitationResponseDto> {
    return this.projectTeamsService.revokeInvitation(invitationId, dto, user, request);
  }

  // ---------------------------------------------------------------------------
  // CAPSTONE-043 — Mutual acceptance and activation
  // ---------------------------------------------------------------------------

  @Post('formation-requests/:id/decisions')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Submit a member or supervisor acceptance decision',
    description:
      'Records a member or supervisor approval for a formation request. Decisions are idempotent per actor and request.',
  })
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: SubmitAcceptanceDecisionDto })
  @ApiCreatedResponse({ type: AcceptanceDecisionResponseDto })
  async submitAcceptanceDecision(
    @Param('id', new ParseUUIDPipe({ version: '4' })) formationRequestId: string,
    @Body() dto: SubmitAcceptanceDecisionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<AcceptanceDecisionResponseDto> {
    return this.projectTeamsService.submitAcceptanceDecision(
      formationRequestId,
      dto,
      user,
      request,
    );
  }

  @Post('formation-requests/:id/activate')
  @Roles('supervisor', 'project-owner', 'tenant-admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a project team',
    description:
      'Activates the team once all configured member and supervisor approvals are present. ' +
      'Atomically reserves capacity for the current term and rejects stale or duplicate activations.',
  })
  @ApiParam({ name: 'id', type: String, format: 'uuid' })
  @ApiBody({ type: ActivateTeamDto })
  @ApiOkResponse({ type: TeamActivationResponseDto })
  async activateTeam(
    @Param('id', new ParseUUIDPipe({ version: '4' })) formationRequestId: string,
    @Body() dto: ActivateTeamDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<TeamActivationResponseDto> {
    return this.projectTeamsService.activateTeam(formationRequestId, dto, user, request);
  }

  // ---------------------------------------------------------------------------
  // CAPSTONE-044 — Project roles and responsibilities
  // ---------------------------------------------------------------------------

  @Post('roles')
  @Roles('project-owner', 'supervisor', 'tenant-admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Define a project role',
    description:
      'Defines a standard (lead, researcher, developer, designer, analyst, writer, reviewer) or custom project role ' +
      'with responsibilities and permission scopes.',
  })
  @ApiBody({ type: CreateProjectRoleDto })
  @ApiCreatedResponse({ type: ProjectRoleResponseDto })
  async createProjectRole(
    @Body() dto: CreateProjectRoleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<ProjectRoleResponseDto> {
    return this.projectTeamsService.createProjectRole(dto, user, request);
  }

  @Get('roles')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin', 'auditor')
  @ApiOperation({ summary: 'List project roles' })
  @ApiQuery({ name: 'projectId', required: false, type: String })
  @ApiOkResponse({ type: ProjectRoleResponseDto, isArray: true })
  async listProjectRoles(
    @Query('projectId') projectId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectRoleResponseDto[]> {
    return this.projectTeamsService.listProjectRoles(projectId, user);
  }

  @Get('roles/:roleId')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin', 'auditor')
  @ApiOperation({ summary: 'Get a project role definition' })
  @ApiParam({ name: 'roleId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: ProjectRoleResponseDto })
  async getProjectRole(
    @Param('roleId', new ParseUUIDPipe({ version: '4' })) roleId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectRoleResponseDto> {
    return this.projectTeamsService.getProjectRole(roleId, user);
  }

  @Patch('roles/:roleId')
  @Roles('project-owner', 'supervisor', 'tenant-admin')
  @ApiOperation({ summary: 'Update a project role definition' })
  @ApiParam({ name: 'roleId', type: String, format: 'uuid' })
  @ApiBody({ type: UpdateProjectRoleDto })
  @ApiOkResponse({ type: ProjectRoleResponseDto })
  async updateProjectRole(
    @Param('roleId', new ParseUUIDPipe({ version: '4' })) roleId: string,
    @Body() dto: UpdateProjectRoleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<ProjectRoleResponseDto> {
    return this.projectTeamsService.updateProjectRole(roleId, dto, user, request);
  }

  @Delete('roles/:roleId')
  @Roles('project-owner', 'tenant-admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a project role definition' })
  @ApiParam({ name: 'roleId', type: String, format: 'uuid' })
  @ApiNoContentResponse({ description: 'Role definition deleted' })
  async deleteProjectRole(
    @Param('roleId', new ParseUUIDPipe({ version: '4' })) roleId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<void> {
    await this.projectTeamsService.deleteProjectRole(roleId, user, request);
  }

  @Post('roles/:roleId/assignments')
  @Roles('project-owner', 'supervisor', 'tenant-admin')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Assign a project role to a team member',
    description:
      'Assigns a role definition to a member of an activated team. Duplicate assignments are rejected idempotently.',
  })
  @ApiParam({ name: 'roleId', type: String, format: 'uuid' })
  @ApiBody({ type: AssignProjectRoleDto })
  @ApiCreatedResponse({ type: ProjectRoleAssignmentResponseDto })
  async assignProjectRole(
    @Param('roleId', new ParseUUIDPipe({ version: '4' })) roleId: string,
    @Body() dto: AssignProjectRoleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<ProjectRoleAssignmentResponseDto> {
    return this.projectTeamsService.assignProjectRole(roleId, dto, user, request);
  }

  @Get('roles/:roleId/assignments')
  @Roles('student', 'researcher', 'supervisor', 'project-owner', 'tenant-admin', 'auditor')
  @ApiOperation({ summary: 'List assignments for a project role' })
  @ApiParam({ name: 'roleId', type: String, format: 'uuid' })
  @ApiOkResponse({ type: ProjectRoleAssignmentResponseDto, isArray: true })
  async listProjectRoleAssignments(
    @Param('roleId', new ParseUUIDPipe({ version: '4' })) roleId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectRoleAssignmentResponseDto[]> {
    return this.projectTeamsService.listProjectRoleAssignments(roleId, user);
  }

  @Delete('roles/:roleId/assignments/:assignmentId')
  @Roles('project-owner', 'supervisor', 'tenant-admin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a project role assignment' })
  @ApiParam({ name: 'roleId', type: String, format: 'uuid' })
  @ApiParam({ name: 'assignmentId', type: String, format: 'uuid' })
  @ApiNoContentResponse({ description: 'Role assignment removed' })
  async removeProjectRoleAssignment(
    @Param('roleId', new ParseUUIDPipe({ version: '4' })) roleId: string,
    @Param('assignmentId', new ParseUUIDPipe({ version: '4' })) assignmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<void> {
    await this.projectTeamsService.removeProjectRoleAssignment(
      roleId,
      assignmentId,
      user,
      request,
    );
  }
}