import { Module } from '@nestjs/common';
import { CapstoneGuardianConsentAuditService } from './capstone-guardian-consent-audit.service';
import { CapstoneGuardianConsentController } from './capstone-guardian-consent.controller';
import { CapstoneGuardianConsentRepository } from './capstone-guardian-consent.repository';
import { CapstoneGuardianConsentService } from './capstone-guardian-consent.service';

/**
 * CAPSTONE-051 — Support guardian consent when required.
 *
 * Additive, in-memory and tenant-keyed; needs no migration. Other capstone
 * modules enforce consent by importing this module and calling
 * `CapstoneGuardianConsentService.assertConsent`.
 *
 * Privacy: only opaque verified-relationship references, scope codes,
 * status and hashes are stored. Guardian identity evidence, contact
 * details and consent-form bodies stay with the verification provider and
 * never enter records, audit entries, logs or public ledgers.
 *
 * Rollout is additive and opt-in per module via `assertConsent`; rollback
 * removes the module and discards in-memory state, so consent must be
 * re-collected after a re-deploy until a durable adapter lands.
 */
@Module({
  controllers: [CapstoneGuardianConsentController],
  providers: [
    CapstoneGuardianConsentService,
    CapstoneGuardianConsentRepository,
    CapstoneGuardianConsentAuditService,
  ],
  exports: [CapstoneGuardianConsentService],
})
export class CapstoneGuardianConsentModule {}
