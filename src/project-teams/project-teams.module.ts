import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ProjectsModule } from '../projects/projects.module';
import { UsersModule } from '../users/users.module';
import { NotificationsModule } from '../notifications/notifications.module';

import {
  TeamFormationRequest,
  TeamFormationRequestSchema,
} from './schemas/team-formation-request.schema';
import {
  TeamInvitation,
  TeamInvitationSchema,
} from './schemas/team-invitation.schema';
import {
  TeamAcceptanceDecision,
  TeamAcceptanceDecisionSchema,
} from './schemas/team-acceptance-decision.schema';
import {
  ProjectRoleDefinition,
  ProjectRoleDefinitionSchema,
} from './schemas/project-role-definition.schema';
import {
  TeamMembership,
  TeamMembershipSchema,
} from './schemas/team-membership.schema';

import { TeamFormationRequestsController } from './controllers/team-formation-requests.controller';
import { TeamInvitationsController } from './controllers/team-invitations.controller';
import { TeamAcceptanceController } from './controllers/team-acceptance.controller';
import { ProjectRolesController } from './controllers/project-roles.controller';

import { TeamFormationRequestsService } from './services/team-formation-requests.service';
import { TeamInvitationsService } from './services/team-invitations.service';
import { TeamAcceptanceService } from './services/team-acceptance.service';
import { ProjectRolesService } from './services/project-roles.service';
import { TeamMembershipService } from './services/team-membership.service';
import { TeamExpirySweeperService } from './services/team-expiry-sweeper.service';
import { ProjectTeamsAuditService } from './services/project-teams-audit.service';

import { ProjectTeamsRepository } from './repositories/project-teams.repository';

import { ProjectTeamMemberGuard } from './guards/project-team-member.guard';
import { ProjectTeamRoleGuard } from './guards/project-team-role.guard';
import { ProjectTeamTenantGuard } from './guards/project-team-tenant.guard';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: TeamFormationRequest.name,
        schema: TeamFormationRequestSchema,
      },
      {
        name: TeamInvitation.name,
        schema: TeamInvitationSchema,
      },
      {
        name: TeamAcceptanceDecision.name,
        schema: TeamAcceptanceDecisionSchema,
      },
      {
        name: ProjectRoleDefinition.name,
        schema: ProjectRoleDefinitionSchema,
      },
      {
        name: TeamMembership.name,
        schema: TeamMembershipSchema,
      },
    ]),
    AuditModule,
    AuthModule,
    ProjectsModule,
    UsersModule,
    NotificationsModule,
  ],
  controllers: [
    TeamFormationRequestsController,
    TeamInvitationsController,
    TeamAcceptanceController,
    ProjectRolesController,
  ],
  providers: [
    ProjectTeamsRepository,
    ProjectTeamsAuditService,
    TeamFormationRequestsService,
    TeamInvitationsService,
    TeamAcceptanceService,
    ProjectRolesService,
    TeamMembershipService,
    TeamExpirySweeperService,
    ProjectTeamMemberGuard,
    ProjectTeamRoleGuard,
    ProjectTeamTenantGuard,
  ],
  exports: [
    TeamFormationRequestsService,
    TeamInvitationsService,
    TeamAcceptanceService,
    ProjectRolesService,
    TeamMembershipService,
    ProjectTeamsRepository,
  ],
})
export class ProjectTeamsModule {}