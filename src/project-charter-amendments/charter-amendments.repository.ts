import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ActiveCharterHead,
  CharterAmendmentRecord,
  CharterVersionSnapshot,
} from './charter-amendments.types';

/**
 * In-memory, tenant-keyed store (same pattern as project-objectives):
 * a wrong-tenant lookup structurally misses, so cross-tenant access is
 * indistinguishable from a missing resource. Version snapshots are
 * append-only; there is deliberately no update/delete path for them.
 */
@Injectable()
export class CharterAmendmentsRepository {
  private readonly heads = new Map<string, Map<string, ActiveCharterHead>>();
  private readonly amendments = new Map<
    string,
    Map<string, CharterAmendmentRecord>
  >();
  private readonly snapshots = new Map<
    string,
    Map<string, CharterVersionSnapshot>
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

  getHead(tenantId: string, charterId: string): ActiveCharterHead | undefined {
    return this.bucket(this.heads, tenantId).get(charterId);
  }

  putHead(head: ActiveCharterHead): void {
    this.bucket(this.heads, head.tenantId).set(head.charterId, head);
  }

  putAmendment(record: CharterAmendmentRecord): void {
    this.bucket(this.amendments, record.tenantId).set(record.id, record);
  }

  getAmendment(
    tenantId: string,
    id: string,
  ): CharterAmendmentRecord | undefined {
    return this.bucket(this.amendments, tenantId).get(id);
  }

  amendmentsForCharter(
    tenantId: string,
    charterId: string,
  ): CharterAmendmentRecord[] {
    return [...this.bucket(this.amendments, tenantId).values()].filter(
      (a) => a.charterId === charterId,
    );
  }

  /**
   * Atomic activation commit: the immutable version snapshot, the
   * effective amendment, the moved head and superseded amendments land
   * together or not at all. Append-only: a second snapshot for the same
   * version is a conflict and changes nothing.
   */
  commitActivation(
    snapshot: CharterVersionSnapshot,
    record: CharterAmendmentRecord,
    head: ActiveCharterHead,
    superseded: CharterAmendmentRecord[],
  ): boolean {
    const key = `${snapshot.charterId}:${snapshot.version}`;
    const bucket = this.bucket(this.snapshots, snapshot.tenantId);
    if (bucket.has(key)) {
      return false;
    }
    bucket.set(
      key,
      Object.freeze({
        ...snapshot,
        changedSections: Object.freeze([
          ...snapshot.changedSections,
        ]) as CharterVersionSnapshot['changedSections'],
      }),
    );
    this.putAmendment(record);
    this.putHead(head);
    for (const other of superseded) {
      this.putAmendment(other);
    }
    return true;
  }

  snapshotsForCharter(
    tenantId: string,
    charterId: string,
  ): CharterVersionSnapshot[] {
    return [...this.bucket(this.snapshots, tenantId).values()]
      .filter((s) => s.charterId === charterId)
      .sort((a, b) => a.version - b.version);
  }
}
