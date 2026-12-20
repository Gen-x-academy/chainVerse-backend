import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ConductAuditEntry } from './capstone-conduct.types';

export type ConductAuditMetadata = Omit<
  ConductAuditEntry,
  'id' | 'timestamp' | 'outcome'
> & { outcome?: ConductAuditEntry['outcome'] };

/**
 * In-memory audit log. Stores identifiers and hashes only — never policy text,
 * breach narratives, evidence, or reporter identity.
 */
@Injectable()
export class ConductAuditService {
  private readonly entries: ConductAuditEntry[] = [];

  record(metadata: ConductAuditMetadata): void {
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

  snapshot(tenantId: string): readonly ConductAuditEntry[] {
    return this.entries
      .filter((e) => e.tenantId === tenantId)
      .map((e) => Object.freeze({ ...e }));
  }
}

/**
 * Metadata-only audit record for charter acceptance (CAPSTONE-050).
 *
 * Deliberately excludes charter text, participant identity details, signatures,
 * and any other private payload. Only identifiers, hashes, and the outcome are
 * persisted so the audit trail can be shared without leaking private content.
 */
export interface CharterAcceptanceAuditMetadata {
  tenantId: string;
  actorId: string;
  actorRoles: readonly string[];
  resourceType: string;
  resourceId: string;
  outcome?: ConductAuditEntry['outcome'];
  /** Hash of the accepted charter version (never the charter text itself). */
  fingerprint: string;
  /** Hash of the replay-resistant acceptance intent. */
  requestHash: string;
}

/**
 * Records charter acceptance events as metadata-only audit entries.
 *
 * The service never stores charter text, acceptance statements, signatures, or
 * any other private payload — only the action, tenant, actor, roles, resource
 * type/id, outcome, charter fingerprint, and request hash.
 */
@Injectable()
export class CharterAcceptanceAuditService {
  private readonly entries: ConductAuditEntry[] = [];

  record(metadata: CharterAcceptanceAuditMetadata): ConductAuditEntry {
    const entry: ConductAuditEntry = Object.freeze({
      id: randomUUID(),
      action: 'charter.acceptance.recorded',
      tenantId: metadata.tenantId,
      actorId: metadata.actorId,
      actorRoles: Object.freeze([...metadata.actorRoles]),
      resourceType: metadata.resourceType,
      resourceId: metadata.resourceId,
      outcome: metadata.outcome ?? 'success',
      fingerprint: metadata.fingerprint,
      requestHash: metadata.requestHash,
      timestamp: new Date().toISOString(),
    });
    this.entries.push(entry);
    return Object.freeze({ ...entry });
  }

  /**
   * Returns a tenant-scoped snapshot of charter acceptance audit entries.
   * Entries belonging to other tenants are never exposed.
   */
  snapshot(tenantId: string): readonly ConductAuditEntry[] {
    return this.entries
      .filter((e) => e.tenantId === tenantId)
      .map((e) => Object.freeze({ ...e }));
  }
}