import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { CareerWorkspaceService } from '../services/career-workspace.service';
import { AcceptInviteDto, CreateInviteDto, CreateWorkspaceDto, ExportProfileDto, SwitchRoleDto, UpdateOnboardingStepDto } from '../dto/career-workspace.dto';

@ApiTags('Career Workspace')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('career')
export class CareerWorkspaceController {
  constructor(private readonly service: CareerWorkspaceService) {}

  @Post('workspaces')
  @ApiOperation({ summary: 'Create employer career workspace (org owner/admin)' })
  createWorkspace(@Body() dto: CreateWorkspaceDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.createWorkspace(dto, { userId, role }, audit);
  }

  @Get('workspaces/:organizationId')
  @ApiOperation({ summary: 'Get workspace onboarding state (org member)' })
  getWorkspace(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.getWorkspace(organizationId, { userId, role });
  }

  @Post('workspaces/:organizationId/onboarding')
  @ApiOperation({ summary: 'Update workspace onboarding step (org owner/admin)' })
  updateOnboarding(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @Body() dto: UpdateOnboardingStepDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.updateOnboarding(organizationId, dto, { userId, role }, audit);
  }

  @Post('workspaces/:organizationId/team/invites')
  @ApiOperation({ summary: 'Invite team member to employer workspace (org owner/admin)' })
  invite(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @Body() dto: CreateInviteDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.inviteTeamMember(organizationId, dto, { userId, role }, audit);
  }

  @Get('workspaces/:organizationId/team/invites')
  @ApiOperation({ summary: 'List workspace team invites (org owner/admin)' })
  listInvites(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.listInvites(organizationId, { userId, role });
  }

  @Post('workspaces/:organizationId/team/invites/:inviteId/revoke')
  @ApiOperation({ summary: 'Revoke pending team invite (org owner/admin)' })
  revoke(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @Param('inviteId', new ParseObjectIdPipe()) inviteId: string, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.revokeInvite(organizationId, inviteId, { userId, role }, audit);
  }

  @Post('team/invites/accept')
  @ApiOperation({ summary: 'Accept a workspace team invite' })
  accept(@Body() dto: AcceptInviteDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @CurrentUser('email') email: string, @AuditActor() audit: AuditContext) {
    return this.service.acceptInvite(dto, { userId, role, email }, audit);
  }

  @Get('role-context/me')
  @ApiOperation({ summary: 'Get my active career role context' })
  getRole(@CurrentUser('sub') userId: string) { return this.service.getRoleContext(userId); }

  @Post('role-context/switch')
  @ApiOperation({ summary: 'Switch active career role context' })
  switchRole(@Body() dto: SwitchRoleDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.switchRole({ userId, role }, dto, audit);
  }

  @Post('profile/export')
  @ApiOperation({ summary: 'Export my career profile data (portable JSON with integrity checksum)' })
  exportProfile(@Body() dto: ExportProfileDto, @CurrentUser('sub') userId: string, @AuditActor() audit: AuditContext) {
    return this.service.exportProfile(userId, dto, audit);
  }
}
