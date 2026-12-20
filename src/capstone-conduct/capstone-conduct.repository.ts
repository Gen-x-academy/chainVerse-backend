import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  BreachReferenceRecord,
  CharterAcceptanceRecord,
  CharterVersionRecord,
  ConductAcknowledgementRecord,
  ConductPolicyRecord,
} from './capstone-conduct.types';

/**
 * In-memory, tenant-keyed repository. Every store is bucketed by tenantId, so a
 * cross-tenant lookup structurally returns undefined.
 */
@Injectable()
export class CapstoneConductRepository {
  private readonly policies = new Map<
    string,
    Map<string, ConductPolicyRecord>
  >();
  private readonly acks = new Map<
    string,
    Map<string, ConductAcknowledgementRecord>
  >();
  private readonly breaches = new Map<
    string,
    Map<string, BreachReferenceRecord>
  >();
  private readonly charterVersions = new Map<
    string,
    Map<string, CharterVersionRecord>
  >();
  private readonly charterAcceptances = new Map<
    string,
    Map<string, CharterAcceptanceRecord>
  >();
  private readonly charterAcceptanceIdempotency = new Map<
    string,
    Map<string, string>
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

  // Policies
  putPolicy(record: ConductPolicyRecord): void {
    this.bucket(this.policies, record.tenantId).set(record.id, record);
  }
  getPolicy(tenantId: string, id: string): ConductPolicyRecord | undefined {
    return this.bucket(this.policies, tenantId).get(id);
  }
  listPolicies(tenantId: string): ConductPolicyRecord[] {
    return [...this.bucket(this.policies, tenantId).values()].sort(
      (a, b) => a.version - b.version,
    );
  }
  maxPolicyVersion(tenantId: string): number {
    return this.listPolicies(tenantId).reduce(
      (max, p) => Math.max(max, p.version),
      0,
    );
  }

  // Acknowledgements (keyed by deterministic id → at most one per user/track/version)
  getAck(
    tenantId: string,
    id: string,
  ): ConductAcknowledgementRecord | undefined {
    return this.bucket(this.acks, tenantId).get(id);
  }
  putAck(record: ConductAcknowledgementRecord): void {
    this.bucket(this.acks, record.tenantId).set(record.id, record);
  }
  acksForUser(
    tenantId: string,
    userId: string,
  ): ConductAcknowledgementRecord[] {
    return [...this.bucket(this.acks, tenantId).values()].filter(
      (a) => a.userId === userId,
    );
  }

  // Breach references
  putBreach(record: BreachReferenceRecord): void {
    this.bucket(this.breaches, record.tenantId).set(record.id, record);
  }
  getBreach(tenantId: string, id: string): BreachReferenceRecord | undefined {
    return this.bucket(this.breaches, tenantId).get(id);
  }
  findBreachByCase(
    tenantId: string,
    caseReference: string,
  ): BreachReferenceRecord | undefined {
    return [...this.bucket(this.breaches, tenantId).values()].find(
      (b) => b.caseReference === caseReference,
    );
  }
  listBreaches(tenantId: string): BreachReferenceRecord[] {
    return [...this.bucket(this.breaches, tenantId).values()];
  }

  // Charter versions
  putCharterVersion(record: CharterVersionRecord): void {
    this.bucket(this.charterVersions, record.tenantId).set(record.id, record);
  }
  getCharterVersion(
    tenantId: string,
    id: string,
  ): CharterVersionRecord | undefined {
    return this.bucket(this.charterVersions, tenantId).get(id);
  }
  listCharterVersions(tenantId: string): CharterVersionRecord[] {
    return [...this.bucket(this.charterVersions, tenantId).values()].sort(
      (a, b) => a.version - b.version,
    );
  }
  maxCharterVersion(tenantId: string, charterId: string): number {
    return this.listCharterVersions(tenantId)
      .filter((v) => v.charterId === charterId)
      .reduce((max, v) => Math.max(max, v.version), 0);
  }
  findCharterVersion(
    tenantId: string,
    charterId: string,
    version: number,
  ): CharterVersionRecord | undefined {
    return this.listCharterVersions(tenantId).find(
      (v) => v.charterId === charterId && v.version === version,
    );
  }

  /**
   * Deterministic uniqueness key: tenant + charterId + charterVersion +
   * actorId + intentNonce. Duplicate approvals are structurally impossible.
   */
  private acceptanceKey(record: {
    tenantId: string;
    charterId: string;
    charterVersion: number;
    actorId: string;
    intentNonce: string;
  }): string {
    return [
      record.tenantId,
      record.charterId,
      record.charterVersion,
      record.actorId,
      record.intentNonce,
    ].join('::');
  }

  // Charter acceptances
  getCharterAcceptance(
    tenantId: string,
    id: string,
  ): CharterAcceptanceRecord | undefined {
    return this.bucket(this.charterAcceptances, tenantId).get(id);
  }
  putCharterAcceptance(record: CharterAcceptanceRecord): void {
    const key = this.acceptanceKey(record);
    const bucket = this.bucket(this.charterAcceptances, record.tenantId);
    // Store under the deterministic key so a duplicate approval overwrites
    // rather than creating a second record.
    bucket.set(key, record);
    if (record.idempotencyKey) {
      this.bucket(this.charterAcceptanceIdempotency, record.tenantId).set(
        record.idempotencyKey,
        key,
      );
    }
  }
  findCharterAcceptanceByKey(
    tenantId: string,
    key: {
      charterId: string;
      charterVersion: number;
      actorId: string;
      intentNonce: string;
    },
  ): CharterAcceptanceRecord | undefined {
    return this.bucket(this.charterAcceptances, tenantId).get(
      this.acceptanceKey({ tenantId, ...key }),
    );
  }
  findCharterAcceptanceByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
  ): CharterAcceptanceRecord | undefined {
    const key = this.bucket(this.charterAcceptanceIdempotency, tenantId).get(
      idempotencyKey,
    );
    if (!key) return undefined;
    return this.bucket(this.charterAcceptances, tenantId).get(key);
  }
  listCharterAcceptances(tenantId: string): CharterAcceptanceRecord[] {
    return [...this.bucket(this.charterAcceptances, tenantId).values()];
  }
  acceptancesForCharterVersion(
    tenantId: string,
    charterId: string,
    charterVersion: number,
  ): CharterAcceptanceRecord[] {
    return this.listCharterAcceptances(tenantId).filter(
      (a) =>
        a.charterId === charterId && a.charterVersion === charterVersion,
    );
  }
}
