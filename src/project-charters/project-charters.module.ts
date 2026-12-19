import { Module } from '@nestjs/common';
import { ProjectChartersController } from './project-charters.controller';
import { ProjectChartersService } from './project-charters.service';
import { ProjectChartersRepository } from './project-charters.repository';
import { ProjectChartersAuditService } from './project-charters-audit.service';
import { ProjectChartersRoleGuard } from './guards/project-charters-role.guard';
import { TermsConditionsManagementModule } from '../terms-conditions-management/terms-conditions-management.module';
import { CapstoneConductModule } from '../capstone-conduct/capstone-conduct.module';
import { IdempotencyModule } from '../idempotency/idempotency.module';

@Module({
  imports: [
    TermsConditionsManagementModule,
    CapstoneConductModule,
    IdempotencyModule,
  ],
  controllers: [ProjectChartersController],
  providers: [
    ProjectChartersService,
    ProjectChartersRepository,
    ProjectChartersAuditService,
    ProjectChartersRoleGuard,
  ],
  exports: [ProjectChartersService],
})
export class ProjectChartersModule {}