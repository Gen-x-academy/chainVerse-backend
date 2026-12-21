import { Module } from '@nestjs/common';
import { CharterAmendmentsAuditService } from './charter-amendments-audit.service';
import { CharterAmendmentsController } from './charter-amendments.controller';
import { CharterAmendmentsRepository } from './charter-amendments.repository';
import { CharterAmendmentsService } from './charter-amendments.service';

/**
 * CAPSTONE-052 — Amend active project charters.
 *
 * Additive, in-memory, tenant-keyed; no migration. Complements the
 * CAPSTONE-049 project-charters module: this module owns the amendment
 * lifecycle (propose → required approvals → effective date → immutable
 * version snapshot) for charters that are already active.
 */
@Module({
  controllers: [CharterAmendmentsController],
  providers: [
    CharterAmendmentsService,
    CharterAmendmentsRepository,
    CharterAmendmentsAuditService,
  ],
  exports: [CharterAmendmentsService],
})
export class CharterAmendmentsModule {}
