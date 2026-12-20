import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CharterAmendmentAuditEntry } from './charter-amendments.types';

export type CharterAmendmentAuditMetadata = Omit<
  CharterAmendmentAuditEntry,
  'id' | 'timestamp' | 'outcome' | 'resourceType'
> & { outcome?: CharterAmendmentAuditEntry['outcome'] };

/** Metadata-only audit log: ids, hashes, outcomes. Never content or reasons. */
@Injectable()
export class CharterAmendmentsAuditService {
  private readonly entries: CharterAmendmentAuditEntry[] = [];

  record(metadata: CharterAmendmentAuditMetadata): void {
    this.entries.push(
      Object.freeze({
        id: randomUUID(),
        action: metadata.action,
        tenantId: metadata.tenantId,
        actorId: metadata.actorId,
        actorRoles: Object.freeze([...metadata.actorRoles]),
        resourceType: 'project_charter_amendment' as const,
        resourceId: metadata.resourceId,
        outcome: metadata.outcome ?? 'success',
        fingerprint: metadata.fingerprint,
        requestHash: metadata.requestHash,
        timestamp: new Date().toISOString(),
      }),
    );
  }

  snapshot(tenantId: string): readonly CharterAmendmentAuditEntry[] {
    return this.entries
      .filter((e) => e.tenantId === tenantId)
      .map((e) => Object.freeze({ ...e }));
  }
}
