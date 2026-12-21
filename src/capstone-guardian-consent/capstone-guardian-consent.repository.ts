import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CapstoneGuardianConsentRecord,
  GuardianConsentRequirementRecord,
  GuardianRelationshipRecord,
} from './capstone-guardian-consent.types';

/**
 * In-memory, tenant-keyed repository (same pattern as capstone-conduct).
 * Every store is bucketed by tenantId, so a cross-tenant lookup
 * structurally returns undefined. A durable adapter must enforce unique
 * (tenantId, projectId, participantId) on requirements and keep consent
 * decisions append-only: superseded/revoked rows are never deleted.
 */
@Injectable()
export class CapstoneGuardianConsentRepository {
  private readonly requirements = new Map<
    string,
    Map<string, GuardianConsentRequirementRecord>
  >();
  private readonly relationships = new Map<
    string,
    Map<string, GuardianRelationshipRecord>
  >();
  private readonly consents = new Map<
    string,
    Map<string, CapstoneGuardianConsentRecord>
  >();

  newId(): string {
    return randomUUID();
  }

  private bucket<T>(store: Map<string, Map<string, T>>, tenantId: string) {
    let entries = store.get(tenantId);
    if (!entries) {
      entries = new Map<string, T>();
      store.set(tenantId, entries);
    }
    return entries;
  }

  putRequirement(record: GuardianConsentRequirementRecord): void {
    this.bucket(this.requirements, record.tenantId).set(record.id, record);
  }

  getRequirement(
    tenantId: string,
    id: string,
  ): GuardianConsentRequirementRecord | undefined {
    return this.bucket(this.requirements, tenantId).get(id);
  }

  findRequirement(
    tenantId: string,
    projectId: string,
    participantId: string,
  ): GuardianConsentRequirementRecord | undefined {
    return [...this.bucket(this.requirements, tenantId).values()].find(
      (r) => r.projectId === projectId && r.participantId === participantId,
    );
  }

  putRelationship(record: GuardianRelationshipRecord): void {
    this.bucket(this.relationships, record.tenantId).set(record.id, record);
  }

  getRelationship(
    tenantId: string,
    id: string,
  ): GuardianRelationshipRecord | undefined {
    return this.bucket(this.relationships, tenantId).get(id);
  }

  findRelationshipByRef(
    tenantId: string,
    verifiedRelationshipRef: string,
  ): GuardianRelationshipRecord | undefined {
    return [...this.bucket(this.relationships, tenantId).values()].find(
      (r) => r.verifiedRelationshipRef === verifiedRelationshipRef,
    );
  }

  putConsent(record: CapstoneGuardianConsentRecord): void {
    this.bucket(this.consents, record.tenantId).set(record.id, record);
  }

  getConsent(
    tenantId: string,
    id: string,
  ): CapstoneGuardianConsentRecord | undefined {
    return this.bucket(this.consents, tenantId).get(id);
  }

  listConsents(
    tenantId: string,
    projectId: string,
    participantId: string,
  ): CapstoneGuardianConsentRecord[] {
    return [...this.bucket(this.consents, tenantId).values()]
      .filter(
        (c) => c.projectId === projectId && c.participantId === participantId,
      )
      .sort((a, b) => a.grantedAt.localeCompare(b.grantedAt));
  }
}
