import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { GuardianConsentAuditEntry } from './capstone-guardian-consent.types';

export type GuardianConsentAuditMetadata = Omit<
  GuardianConsentAuditEntry,
  'id' | 'timestamp' | 'outcome'
> & { outcome?: GuardianConsentAuditEntry['outcome'] };

/**
 * Metadata-only audit log. Stores identifiers and hashes only — never
 * guardian identity evidence, contact details, consent-form bodies or
 * free-text reasons.
 */
@Injectable()
export class CapstoneGuardianConsentAuditService {
  private readonly entries: GuardianConsentAuditEntry[] = [];

  record(metadata: GuardianConsentAuditMetadata): void {
    this.entries.push(
      Object.freeze({
        id: randomUUID(),
        action: metadata.action,
        tenantId: metadata.tenantId,
        actorId: metadata.actorId,
        actorRoles: Object.freeze([...metadata.actorRoles]),
        resourceType: metadata.resourceType,
        resourceId: metadata.resourceId,
        outcome: metadata.outcome ?? 'success',
        fingerprint: metadata.fingerprint,
        requestHash: metadata.requestHash,
        timestamp: new Date().toISOString(),
      }),
    );
  }

  snapshot(tenantId: string): readonly GuardianConsentAuditEntry[] {
    return this.entries
      .filter((e) => e.tenantId === tenantId)
      .map((e) => Object.freeze({ ...e }));
  }
}
