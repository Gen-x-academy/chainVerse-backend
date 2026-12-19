import { Module } from '@nestjs/common';
import { TeamMembershipController } from './team-membership.controller';
import { TeamMembershipService } from './team-membership.service';
import { TeamMembershipRepository } from './team-membership.repository';
import { TeamMembershipAuditService } from './team-membership-audit.service';
import { TeamMembershipAccessGuard } from './team-membership-access.guard';
import { TeamMembershipReconciliationService } from './team-membership-reconciliation.service';
import { TeamMembershipNotificationService } from './team-membership-notification.service';

@Module({
  controllers: [TeamMembershipController],
  providers: [
    TeamMembershipService,
    TeamMembershipRepository,
    TeamMembershipAuditService,
    TeamMembershipAccessGuard,
    TeamMembershipReconciliationService,
    TeamMembershipNotificationService,
  ],
  exports: [
    TeamMembershipService,
    TeamMembershipRepository,
    TeamMembershipAccessGuard,
  ],
})
export class TeamMembershipModule {}