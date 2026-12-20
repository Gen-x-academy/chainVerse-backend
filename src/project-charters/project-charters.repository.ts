import { Injectable } from '@nestjs/common';

export interface ProjectCharterRecord {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  scope: string;
  outcomes: string[];
  roles: Array<{ role: string; assigneeId: string; responsibilities?: string }>;
  governance: Record<string, unknown>;
  communication: Record<string, unknown>;
  timeline: Record<string, unknown>;
  funding: Record<string, unknown>;
  ip: Record<string, unknown>;
  data: Record<string, unknown>;
  publication: Record<string, unknown>;
  conduct: Record<string, unknown>;
  acceptedTermVersions: Record<string, string>;
  status: 'draft' | 'active' | 'archived';
  version: number;
  etag: string;
  createdBy: string;
  createdAt: Date;
  updatedBy: string;
  updatedAt: Date;
}

export interface CreateCharterInput {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  scope: string;
  outcomes: string[];
  roles: Array<{ role: string; assigneeId: string; responsibilities?: string }>;
  governance: Record<string, unknown>;
  communication: Record<string, unknown>;
  timeline: Record<string, unknown>;
  funding: Record<string, unknown>;
  ip: Record<string, unknown>;
  data: Record<string, unknown>;
  publication: Record<string, unknown>;
  conduct: Record<string, unknown>;
  acceptedTermVersions: Record<string, string>;
  status: 'draft' | 'active' | 'archived';
  createdBy: string;
}

export interface UpdateCharterInput {
  title?: string;
  scope?: string;
  outcomes?: string[];
  roles?: Array<{ role: string; assigneeId: string; responsibilities?: string }>;
  governance?: Record<string, unknown>;
  communication?: Record<string, unknown>;
  timeline?: Record<string, unknown>;
  funding?: Record<string, unknown>;
  ip?: Record<string, unknown>;
  data?: Record<string, unknown>;
  publication?: Record<string, unknown>;
  conduct?: Record<string, unknown>;
  acceptedTermVersions?: Record<string, string>;
  status?: 'draft' | 'active' | 'archived';
  updatedBy: string;
}

export interface IdempotencyRecord<T = unknown> {
  key: string;
  tenantId: string;
  scope: string;
  requestHash: string;
  response: T;
  createdAt: Date;
}

export class DuplicateCharterError extends Error {
  readonly code = 'CHARTER_ALREADY_EXISTS';
  constructor(tenantId: string, projectId: string) {
    super(`A charter already exists for tenant ${tenantId} and project ${projectId}`);
    this.name = 'DuplicateCharterError';
  }
}

export class CharterNotFoundError extends Error {
  readonly code = 'CHARTER_NOT_FOUND';
  constructor(id: string) {
    super(`Project charter ${id} was not found`);
    this.name = 'CharterNotFoundError';
  }
}

export class CharterVersionConflictError extends Error {
  readonly code = 'CHARTER_VERSION_CONFLICT';
  constructor(id: string, expected: string, actual: string) {
    super(`Project charter ${id} version conflict: expected ${expected}, actual ${actual}`);
    this.name = 'CharterVersionConflictError';
  }
}

export class IdempotencyConflictError extends Error {
  readonly code = 'IDEMPOTENCY_KEY_CONFLICT';
  constructor(key: string) {
    super(`Idempotency key ${key} was already used with a different request payload`);
    this.name = 'IdempotencyConflictError';
  }
}

@Injectable()
export class ProjectChartersRepository {
  private readonly charters = new Map<string, ProjectCharterRecord>();
  private readonly charterIdByTenantProject = new Map<string, string>();
  private readonly idempotency = new Map<string, IdempotencyRecord>();

  private tenantProjectKey(tenantId: string, projectId: string): string {
    return `${tenantId}::${projectId}`;
  }

  private idempotencyKey(tenantId: string, scope: string, key: string): string {
    return `${tenantId}::${scope}::${key}`;
  }

  private computeEtag(record: Pick<ProjectCharterRecord, 'id' | 'version' | 'updatedAt'>): string {
    return `W/"${record.id}-${record.version}-${record.updatedAt.getTime()}"`;
  }

  findById(tenantId: string, id: string): ProjectCharterRecord | undefined {
    const record = this.charters.get(id);
    if (!record || record.tenantId !== tenantId) {
      return undefined;
    }
    return record;
  }

  findByProject(tenantId: string, projectId: string): ProjectCharterRecord | undefined {
    const id = this.charterIdByTenantProject.get(this.tenantProjectKey(tenantId, projectId));
    if (!id) {
      return undefined;
    }
    return this.findById(tenantId, id);
  }

  listByTenant(tenantId: string): ProjectCharterRecord[] {
    return Array.from(this.charters.values()).filter((c) => c.tenantId === tenantId);
  }

  create(input: CreateCharterInput): ProjectCharterRecord {
    const key = this.tenantProjectKey(input.tenantId, input.projectId);
    if (this.charterIdByTenantProject.has(key)) {
      throw new DuplicateCharterError(input.tenantId, input.projectId);
    }
    if (this.charters.has(input.id)) {
      throw new DuplicateCharterError(input.tenantId, input.projectId);
    }

    const now = new Date();
    const record: ProjectCharterRecord = {
      id: input.id,
      tenantId: input.tenantId,
      projectId: input.projectId,
      title: input.title,
      scope: input.scope,
      outcomes: [...input.outcomes],
      roles: input.roles.map((r) => ({ ...r })),
      governance: { ...input.governance },
      communication: { ...input.communication },
      timeline: { ...input.timeline },
      funding: { ...input.funding },
      ip: { ...input.ip },
      data: { ...input.data },
      publication: { ...input.publication },
      conduct: { ...input.conduct },
      acceptedTermVersions: { ...input.acceptedTermVersions },
      status: input.status,
      version: 1,
      etag: '',
      createdBy: input.createdBy,
      createdAt: now,
      updatedBy: input.createdBy,
      updatedAt: now,
    };
    record.etag = this.computeEtag(record);

    this.charters.set(record.id, record);
    this.charterIdByTenantProject.set(key, record.id);
    return record;
  }

  update(
    tenantId: string,
    id: string,
    expectedEtag: string,
    input: UpdateCharterInput,
  ): ProjectCharterRecord {
    const existing = this.findById(tenantId, id);
    if (!existing) {
      throw new CharterNotFoundError(id);
    }
    if (existing.etag !== expectedEtag) {
      throw new CharterVersionConflictError(id, expectedEtag, existing.etag);
    }

    const now = new Date();
    const updated: ProjectCharterRecord = {
      ...existing,
      title: input.title ?? existing.title,
      scope: input.scope ?? existing.scope,
      outcomes: input.outcomes ? [...input.outcomes] : existing.outcomes,
      roles: input.roles ? input.roles.map((r) => ({ ...r })) : existing.roles,
      governance: input.governance ? { ...input.governance } : existing.governance,
      communication: input.communication ? { ...input.communication } : existing.communication,
      timeline: input.timeline ? { ...input.timeline } : existing.timeline,
      funding: input.funding ? { ...input.funding } : existing.funding,
      ip: input.ip ? { ...input.ip } : existing.ip,
      data: input.data ? { ...input.data } : existing.data,
      publication: input.publication ? { ...input.publication } : existing.publication,
      conduct: input.conduct ? { ...input.conduct } : existing.conduct,
      acceptedTermVersions: input.acceptedTermVersions
        ? { ...input.acceptedTermVersions }
        : existing.acceptedTermVersions,
      status: input.status ?? existing.status,
      version: existing.version + 1,
      updatedBy: input.updatedBy,
      updatedAt: now,
    };
    updated.etag = this.computeEtag(updated);

    this.charters.set(id, updated);
    return updated;
  }

  acceptTermVersions(
    tenantId: string,
    id: string,
    expectedEtag: string,
    termVersions: Record<string, string>,
    updatedBy: string,
  ): ProjectCharterRecord {
    const existing = this.findById(tenantId, id);
    if (!existing) {
      throw new CharterNotFoundError(id);
    }
    if (existing.etag !== expectedEtag) {
      throw new CharterVersionConflictError(id, expectedEtag, existing.etag);
    }

    const now = new Date();
    const updated: ProjectCharterRecord = {
      ...existing,
      acceptedTermVersions: { ...existing.acceptedTermVersions, ...termVersions },
      version: existing.version + 1,
      updatedBy,
      updatedAt: now,
    };
    updated.etag = this.computeEtag(updated);

    this.charters.set(id, updated);
    return updated;
  }

  delete(tenantId: string, id: string): boolean {
    const existing = this.findById(tenantId, id);
    if (!existing) {
      return false;
    }
    this.charters.delete(id);
    this.charterIdByTenantProject.delete(this.tenantProjectKey(existing.tenantId, existing.projectId));
    return true;
  }

  getIdempotencyRecord<T = unknown>(
    tenantId: string,
    scope: string,
    key: string,
  ): IdempotencyRecord<T> | undefined {
    return this.idempotency.get(this.idempotencyKey(tenantId, scope, key)) as
      | IdempotencyRecord<T>
      | undefined;
  }

  saveIdempotencyRecord<T = unknown>(
    tenantId: string,
    scope: string,
    key: string,
    requestHash: string,
    response: T,
  ): IdempotencyRecord<T> {
    const composite = this.idempotencyKey(tenantId, scope, key);
    const existing = this.idempotency.get(composite);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new IdempotencyConflictError(key);
      }
      return existing as IdempotencyRecord<T>;
    }
    const record: IdempotencyRecord<T> = {
      key,
      tenantId,
      scope,
      requestHash,
      response,
      createdAt: new Date(),
    };
    this.idempotency.set(composite, record);
    return record;
  }

  clear(): void {
    this.charters.clear();
    this.charterIdByTenantProject.clear();
    this.idempotency.clear();
  }
}