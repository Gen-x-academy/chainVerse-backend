import { Module } from '@nestjs/common';
import { ConductAuditService } from './capstone-conduct-audit.service';
import { CapstoneConductController } from './capstone-conduct.controller';
import { CapstoneConductRepository } from './capstone-conduct.repository';
import { CapstoneConductService } from './capstone-conduct.service';
import { CharterAcceptanceAuditService } from './charter-acceptance-audit.service';
import { CharterAcceptanceController } from './charter-acceptance.controller';
import { CharterAcceptanceRepository } from './charter-acceptance.repository';
import { CharterAcceptanceService } from './charter-acceptance.service';

/**
 * CAPSTONE-055 — Capstone code of conduct.
 * CAPSTONE-050 — Charter acceptance.
 *
 * Additive, in-memory and tenant-keyed; needs no migration. Other capstone
 * modules enforce acceptance by importing this module and calling
 * `CapstoneConductService.assertCompliant` (code of conduct) or
 * `CharterAcceptanceService.assertAccepted` (charter acceptance).
 *
 * Dependencies:
 * - No external infrastructure is required. Persistence is in-memory and
 *   tenant-keyed, so no migration or queue is needed.
 * - `CONDUCT_NOTIFIER` (optional) delivers code-of-conduct re-acknowledgement
 *   notices. `CHARTER_NOTIFIER` (optional) delivers charter expiry/reminder
 *   notices. When absent, notices are recorded as audit events only.
 * - Background processing: charter acceptance expiry is evaluated lazily on
 *   read/assert and by the optional notifier; no scheduler is required.
 *
 * Privacy boundaries:
 * - Charter acceptance records store only actor id, charter hash, charter
 *   version, timestamp, expiry and a replay-resistant intent nonce. No
 *   private proposal, research, identity, safety or financial payloads are
 *   persisted, logged, or written to public ledgers.
 * - Audit records contain identifiers and hashes only — never the accepted
 *   charter body or any private payload.
 * - All reads and writes are scoped to the caller's tenant; cross-tenant
 *   access is denied by default.
 *
 * Rollout / rollback:
 * - Rollout is additive: existing conduct behaviour is unchanged and charter
 *   acceptance is opt-in per capstone module via `assertAccepted`.
 * - Rollback is safe: removing the charter-acceptance providers/controller
 *   leaves code-of-conduct enforcement intact; in-memory acceptance state is
 *   discarded and must be re-collected after re-deploy.
 */
@Module({
  controllers: [CapstoneConductController, CharterAcceptanceController],
  providers: [
    CapstoneConductService,
    CapstoneConductRepository,
    ConductAuditService,
    CharterAcceptanceService,
    CharterAcceptanceRepository,
    CharterAcceptanceAuditService,
  ],
  exports: [CapstoneConductService, CharterAcceptanceService],
})
export class CapstoneConductModule {}