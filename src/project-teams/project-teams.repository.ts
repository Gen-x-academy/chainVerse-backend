import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';

/* -------------------------------------------------------------------------- */
/*                                   Types                                    */
/* -------------------------------------------------------------------------- */

export type TeamFormationRequestStatus =
  | 'draft'
  | 'open'
  | 'partially_filled'
  | 'fulfilled'
  | 'expired'
  | 'cancelled'
  | 'rejected';

export type TeamInvitationStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'revoked';

export type AcceptanceDecisionStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export type AcceptanceDecisionKind = 'member' | 'supervisor';

export type ProjectRoleKind =
  | 'lead'
  | 'researcher'
  | 'developer'
  | 'designer'
  | 'analyst'
  | 'writer'
  | 'reviewer'
  | 'custom';

export type ProjectRoleScope =
  | 'project:read'
  | 'project:write'
  | 'project:admin'
  | 'team:manage'
  | 'team:invite'
  | 'team:approve'
  | 'deliverable:write'
  | 'deliverable:review'
  | 'research:write'
  | 'research:review'
  | 'budget:read'
  | 'budget:write';

export interface RequestedRole {
  roleKey: string;
  roleKind: ProjectRoleKind;
  headcount: number;
  requiredSkills: string[];
  optionalSkills?: string[];
  responsibilities?: string[];
}

export interface SkillCoverage {
  skill: string;
  required: boolean;
  coveredBy?: string[];
  coverageCount: number;
}

export interface TeamFormationRequest {
  id: string;
  tenantId: string;
  projectId: string;
  initiatorId: string;
  title: string;
  description?: string;
  status: TeamFormationRequestStatus;
  requestedRoles: RequestedRole[];
  skillCoverage: SkillCoverage[];
  maxMembers: number;
  reservedMembers: number;
  termId?: string;
  expiresAt: Date;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
  cancelledAt?: Date;
  cancelledBy?: string;
  version: number;
}

export interface TeamInvitation {
  id: string;
  tenantId: string;
  requestId: string;
  projectId: string;
  inviteeId: string;
  invitedBy: string;
  intendedRoleKey: string;
  intendedRoleKind: ProjectRoleKind;
  terms: {
    commitmentHoursPerWeek?: number;
    durationWeeks?: number;
    compensation?: string;
    notes?: string;
  };
  /** Privacy-safe project context: no private proposal/research content. */
  projectContext: {
    projectId: string;
    projectTitle: string;
    projectCategory?: string;
    termId?: string;
  };
  status: TeamInvitationStatus;
  expiresAt: Date;
  respondedAt?: Date;
  revokedAt?: Date;
  revokedBy?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface AcceptanceDecision {
  id: string;
  tenantId: string;
  requestId: string;
  invitationId?: string;
  projectId: string;
  memberId: string;
  kind: AcceptanceDecisionKind;
  status: AcceptanceDecisionStatus;
  termId?: string;
  decidedBy: string;
  reason?: string;
  decidedAt?: Date;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface ProjectRoleDefinition {
  id: string;
  tenantId: string;
  roleKey: string;
  kind: ProjectRoleKind;
  name: string;
  description?: string;
  responsibilities: string[];
  permissionScopes: ProjectRoleScope[];
  builtIn: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface TeamMembership {
  id: string;
  tenantId: string;
  projectId: string;
  requestId: string;
  memberId: string;
  roleKey: string;
  roleKind: ProjectRoleKind;
  termId?: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CapacityReservation {
  id: string;
  tenantId: string;
  requestId: string;
  projectId: string;
  memberId: string;
  roleKey: string;
  termId?: string;
  released: boolean;
  createdAt: Date;
  releasedAt?: Date;
}

export interface IdempotencyReceipt {
  id: string;
  tenantId: string;
  scope: string;
  key: string;
  resourceId: string;
  createdAt: Date;
}

export interface CreateTeamFormationRequestInput {
  tenantId: string;
  projectId: string;
  initiatorId: string;
  title: string;
  description?: string;
  requestedRoles: RequestedRole[];
  maxMembers: number;
  termId?: string;
  expiresAt: Date;
  idempotencyKey?: string;
}

export interface CreateTeamInvitationInput {
  tenantId: string;
  requestId: string;
  projectId: string;
  inviteeId: string;
  invitedBy: string;
  intendedRoleKey: string;
  intendedRoleKind: ProjectRoleKind;
  terms: TeamInvitation['terms'];
  projectContext: TeamInvitation['projectContext'];
  expiresAt: Date;
  idempotencyKey?: string;
}

export interface CreateAcceptanceDecisionInput {
  tenantId: string;
  requestId: string;
  invitationId?: string;
  projectId: string;
  memberId: string;
  kind: AcceptanceDecisionKind;
  termId?: string;
  decidedBy: string;
  idempotencyKey?: string;
}

export interface CreateProjectRoleDefinitionInput {
  tenantId: string;
  roleKey: string;
  kind: ProjectRoleKind;
  name: string;
  description?: string;
  responsibilities: string[];
  permissionScopes: ProjectRoleScope[];
  builtIn?: boolean;
}

export class DuplicateResourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateResourceError';
  }
}

export class CapacityExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CapacityExceededError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/* -------------------------------------------------------------------------- */
/*                              Built-in roles                                */
/* -------------------------------------------------------------------------- */

export const BUILT_IN_PROJECT_ROLES: ReadonlyArray<
  Omit<ProjectRoleDefinition, 'id' | 'tenantId' | 'createdAt' | 'updatedAt' | 'version'>
> = [
  {
    roleKey: 'lead',
    kind: 'lead',
    name: 'Project Lead',
    description: 'Owns project direction, coordination, and delivery.',
    responsibilities: [
      'Define project milestones and scope',
      'Coordinate team members and supervisors',
      'Approve deliverables and team changes',
    ],
    permissionScopes: [
      'project:read',
      'project:write',
      'project:admin',
      'team:manage',
      'team:invite',
      'team:approve',
      'deliverable:write',
      'deliverable:review',
    ],
    builtIn: true,
    active: true,
  },
  {
    roleKey: 'researcher',
    kind: 'researcher',
    name: 'Researcher',
    description: 'Conducts research and produces research outputs.',
    responsibilities: ['Design and execute research', 'Document findings', 'Maintain research integrity'],
    permissionScopes: ['project:read', 'research:write', 'deliverable:write'],
    builtIn: true,
    active: true,
  },
  {
    roleKey: 'developer',
    kind: 'developer',
    name: 'Developer',
    description: 'Implements technical deliverables.',
    responsibilities: ['Implement features', 'Write tests', 'Maintain code quality'],
    permissionScopes: ['project:read', 'project:write', 'deliverable:write'],
    builtIn: true,
    active: true,
  },
  {
    roleKey: 'designer',
    kind: 'designer',
    name: 'Designer',
    description: 'Designs user experience and visual assets.',
    responsibilities: ['Create designs', 'Validate usability', 'Maintain design system'],
    permissionScopes: ['project:read', 'deliverable:write'],
    builtIn: true,
    active: true,
  },
  {
    roleKey: 'analyst',
    kind: 'analyst',
    name: 'Analyst',
    description: 'Analyzes data and produces insights.',
    responsibilities: ['Analyze data', 'Produce reports', 'Validate metrics'],
    permissionScopes: ['project:read', 'deliverable:write', 'budget:read'],
    builtIn: true,
    active: true,
  },
  {
    roleKey: 'writer',
    kind: 'writer',
    name: 'Writer',
    description: 'Produces documentation and written deliverables.',
    responsibilities: ['Write documentation', 'Edit deliverables', 'Maintain style consistency'],
    permissionScopes: ['project:read', 'deliverable:write'],
    builtIn: true,
    active: true,
  },
  {
    roleKey: 'reviewer',
    kind: 'reviewer',
    name: 'Reviewer',
    description: 'Reviews deliverables and provides feedback.',
    responsibilities: ['Review deliverables', 'Provide actionable feedback', 'Verify acceptance criteria'],
    permissionScopes: ['project:read', 'deliverable:review', 'research:review'],
    builtIn: true,
    active: true,
  },
];

/* -------------------------------------------------------------------------- */
/*                                Repository                                  */
/* -------------------------------------------------------------------------- */

@Injectable()
export class ProjectTeamsRepository {
  private readonly requests = new Map<string, TeamFormationRequest>();
  private readonly invitations = new Map<string, TeamInvitation>();
  private readonly decisions = new Map<string, AcceptanceDecision>();
  private readonly roles = new Map<string, ProjectRoleDefinition>();
  private readonly memberships = new Map<string, TeamMembership>();
  private readonly reservations = new Map<string, CapacityReservation>();
  private readonly receipts = new Map<string, IdempotencyReceipt>();

  constructor() {
    this.seedBuiltInRoles();
  }

  private seedBuiltInRoles(): void {
    for (const role of BUILT_IN_PROJECT_ROLES) {
      const now = new Date();
      const def: ProjectRoleDefinition = {
        ...role,
        id: randomUUID(),
        tenantId: '*',
        createdAt: now,
        updatedAt: now,
        version: 1,
      };
      this.roles.set(this.roleKey(def.tenantId, def.roleKey), def);
    }
  }

  private roleKey(tenantId: string, roleKey: string): string {
    return `${tenantId}::${roleKey}`;
  }

  private receiptKey(tenantId: string, scope: string, key: string): string {
    return `${tenantId}::${scope}::${key}`;
  }

  private requestKey(tenantId: string, projectId: string, initiatorId: string, idempotencyKey?: string): string {
    return `${tenantId}::${projectId}::${initiatorId}::${idempotencyKey ?? ''}`;
  }

  /* ------------------------------ Idempotency ----------------------------- */

  private getReceipt(tenantId: string, scope: string, key?: string): IdempotencyReceipt | undefined {
    if (!key) return undefined;
    return this.receipts.get(this.receiptKey(tenantId, scope, key));
  }

  private saveReceipt(tenantId: string, scope: string, key: string | undefined, resourceId: string): void {
    if (!key) return;
    const receipt: IdempotencyReceipt = {
      id: randomUUID(),
      tenantId,
      scope,
      key,
      resourceId,
      createdAt: new Date(),
    };
    this.receipts.set(this.receiptKey(tenantId, scope, key), receipt);
  }

  /* ------------------------- Team formation requests ---------------------- */

  createTeamFormationRequest(input: CreateTeamFormationRequestInput): TeamFormationRequest {
    const existingReceipt = this.getReceipt(input.tenantId, 'team-formation-request', input.idempotencyKey);
    if (existingReceipt) {
      const existing = this.requests.get(existingReceipt.resourceId);
      if (existing) return existing;
    }

    const duplicateKey = this.requestKey(
      input.tenantId,
      input.projectId,
      input.initiatorId,
      input.idempotencyKey,
    );
    for (const req of this.requests.values()) {
      if (
        req.tenantId === input.tenantId &&
        req.projectId === input.projectId &&
        req.initiatorId === input.initiatorId &&
        req.status !== 'cancelled' &&
        req.status !== 'expired' &&
        req.status !== 'rejected' &&
        this.requestKey(req.tenantId, req.projectId, req.initiatorId, req.idempotencyKey) === duplicateKey
      ) {
        return req;
      }
    }

    const now = new Date();
    const skillCoverage = this.computeSkillCoverage(input.requestedRoles);
    const request: TeamFormationRequest = {
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      initiatorId: input.initiatorId,
      title: input.title,
      description: input.description,
      status: 'open',
      requestedRoles: input.requestedRoles,
      skillCoverage,
      maxMembers: input.maxMembers,
      reservedMembers: 0,
      termId: input.termId,
      expiresAt: input.expiresAt,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    this.requests.set(request.id, request);
    this.saveReceipt(input.tenantId, 'team-formation-request', input.idempotencyKey, request.id);
    return request;
  }

  private computeSkillCoverage(requestedRoles: RequestedRole[]): SkillCoverage[] {
    const map = new Map<string, SkillCoverage>();
    for (const role of requestedRoles) {
      for (const skill of role.requiredSkills) {
        const existing = map.get(skill);
        if (existing) {
          existing.required = true;
        } else {
          map.set(skill, { skill, required: true, coverageCount: 0 });
        }
      }
      for (const skill of role.optionalSkills ?? []) {
        if (!map.has(skill)) {
          map.set(skill, { skill, required: false, coverageCount: 0 });
        }
      }
    }
    return Array.from(map.values());
  }

  findTeamFormationRequestById(tenantId: string, id: string): TeamFormationRequest | undefined {
    const req = this.requests.get(id);
    if (!req || req.tenantId !== tenantId) return undefined;
    return req;
  }

  listTeamFormationRequestsByProject(tenantId: string, projectId: string): TeamFormationRequest[] {
    return Array.from(this.requests.values()).filter(
      (r) => r.tenantId === tenantId && r.projectId === projectId,
    );
  }

  updateTeamFormationRequestStatus(
    tenantId: string,
    id: string,
    status: TeamFormationRequestStatus,
    actorId?: string,
  ): TeamFormationRequest {
    const req = this.findTeamFormationRequestById(tenantId, id);
    if (!req) throw new NotFoundError('Team formation request not found');
    req.status = status;
    req.updatedAt = new Date();
    req.version += 1;
    if (status === 'cancelled') {
      req.cancelledAt = new Date();
      req.cancelledBy = actorId;
    }
    return req;
  }

  /* ------------------------------ Invitations ----------------------------- */

  createTeamInvitation(input: CreateTeamInvitationInput): TeamInvitation {
    const existingReceipt = this.getReceipt(input.tenantId, 'team-invitation', input.idempotencyKey);
    if (existingReceipt) {
      const existing = this.invitations.get(existingReceipt.resourceId);
      if (existing) return existing;
    }

    for (const inv of this.invitations.values()) {
      if (
        inv.tenantId === input.tenantId &&
        inv.requestId === input.requestId &&
        inv.inviteeId === input.inviteeId &&
        inv.intendedRoleKey === input.intendedRoleKey &&
        inv.status !== 'revoked' &&
        inv.status !== 'expired'
      ) {
        throw new DuplicateResourceError('Invitation already exists for this invitee and role');
      }
    }

    const now = new Date();
    const invitation: TeamInvitation = {
      id: randomUUID(),
      tenantId: input.tenantId,
      requestId: input.requestId,
      projectId: input.projectId,
      inviteeId: input.inviteeId,
      invitedBy: input.invitedBy,
      intendedRoleKey: input.intendedRoleKey,
      intendedRoleKind: input.intendedRoleKind,
      terms: input.terms,
      projectContext: input.projectContext,
      status: 'pending',
      expiresAt: input.expiresAt,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    this.invitations.set(invitation.id, invitation);
    this.saveReceipt(input.tenantId, 'team-invitation', input.idempotencyKey, invitation.id);
    return invitation;
  }

  findTeamInvitationById(tenantId: string, id: string): TeamInvitation | undefined {
    const inv = this.invitations.get(id);
    if (!inv || inv.tenantId !== tenantId) return undefined;
    return inv;
  }

  listTeamInvitationsByRequest(tenantId: string, requestId: string): TeamInvitation[] {
    return Array.from(this.invitations.values()).filter(
      (i) => i.tenantId === tenantId && i.requestId === requestId,
    );
  }

  listTeamInvitationsByInvitee(tenantId: string, inviteeId: string): TeamInvitation[] {
    return Array.from(this.invitations.values()).filter(
      (i) => i.tenantId === tenantId && i.inviteeId === inviteeId,
    );
  }

  updateTeamInvitationStatus(
    tenantId: string,
    id: string,
    status: TeamInvitationStatus,
    actorId?: string,
  ): TeamInvitation {
    const inv = this.findTeamInvitationById(tenantId, id);
    if (!inv) throw new NotFoundError('Team invitation not found');
    inv.status = status;
    inv.updatedAt = new Date();
    inv.version += 1;
    if (status === 'accepted' || status === 'declined') {
      inv.respondedAt = new Date();
    }
    if (status === 'revoked') {
      inv.revokedAt = new Date();
      inv.revokedBy = actorId;
    }
    return inv;
  }

  /* --------------------------- Acceptance decisions ----------------------- */

  createAcceptanceDecision(input: CreateAcceptanceDecisionInput): AcceptanceDecision {
    const existingReceipt = this.getReceipt(input.tenantId, 'acceptance-decision', input.idempotencyKey);
    if (existingReceipt) {
      const existing = this.decisions.get(existingReceipt.resourceId);
      if (existing) return existing;
    }

    for (const dec of this.decisions.values()) {
      if (
        dec.tenantId === input.tenantId &&
        dec.requestId === input.requestId &&
        dec.memberId === input.memberId &&
        dec.kind === input.kind &&
        dec.status !== 'withdrawn'
      ) {
        throw new DuplicateResourceError('Acceptance decision already exists for this member and kind');
      }
    }

    const now = new Date();
    const decision: AcceptanceDecision = {
      id: randomUUID(),
      tenantId: input.tenantId,
      requestId: input.requestId,
      invitationId: input.invitationId,
      projectId: input.projectId,
      memberId: input.memberId,
      kind: input.kind,
      status: 'pending',
      termId: input.termId,
      decidedBy: input.decidedBy,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    this.decisions.set(decision.id, decision);
    this.saveReceipt(input.tenantId, 'acceptance-decision', input.idempotencyKey, decision.id);
    return decision;
  }

  findAcceptanceDecisionById(tenantId: string, id: string): AcceptanceDecision | undefined {
    const dec = this.decisions.get(id);
    if (!dec || dec.tenantId !== tenantId) return undefined;
    return dec;
  }

  listAcceptanceDecisionsByRequest(tenantId: string, requestId: string): AcceptanceDecision[] {
    return Array.from(this.decisions.values()).filter(
      (d) => d.tenantId === tenantId && d.requestId === requestId,
    );
  }

  updateAcceptanceDecisionStatus(
    tenantId: string,
    id: string,
    status: AcceptanceDecisionStatus,
    decidedBy: string,
    reason?: string,
  ): AcceptanceDecision {
    const dec = this.findAcceptanceDecisionById(tenantId, id);
    if (!dec) throw new NotFoundError('Acceptance decision not found');
    dec.status = status;
    dec.decidedBy = decidedBy;
    dec.reason = reason;
    dec.decidedAt = new Date();
    dec.updatedAt = new Date();
    dec.version += 1;
    return dec;
  }

  /* --------------------------- Project role definitions ------------------- */

  createProjectRoleDefinition(input: CreateProjectRoleDefinitionInput): ProjectRoleDefinition {
    const key = this.roleKey(input.tenantId, input.roleKey);
    if (this.roles.has(key)) {
      throw new DuplicateResourceError('Role definition already exists for this tenant');
    }
    const now = new Date();
    const def: ProjectRoleDefinition = {
      id: randomUUID(),
      tenantId: input.tenantId,
      roleKey: input.roleKey,
      kind: input.kind,
      name: input.name,
      description: input.description,
      responsibilities: input.responsibilities,
      permissionScopes: input.permissionScopes,
      builtIn: input.builtIn ?? false,
      active: true,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    this.roles.set(key, def);
    return def;
  }

  findProjectRoleDefinition(tenantId: string, roleKey: string): ProjectRoleDefinition | undefined {
    return this.roles.get(this.roleKey(tenantId, roleKey)) ?? this.roles.get(this.roleKey('*', roleKey));
  }

  listProjectRoleDefinitions(tenantId: string): ProjectRoleDefinition[] {
    return Array.from(this.roles.values()).filter(
      (r) => r.tenantId === tenantId || r.tenantId === '*',
    );
  }

  /* ------------------------------- Memberships ---------------------------- */

  createTeamMembership(input: {
    tenantId: string;
    projectId: string;
    requestId: string;
    memberId: string;
    roleKey: string;
    roleKind: ProjectRoleKind;
    termId?: string;
  }): TeamMembership {
    for (const m of this.memberships.values()) {
      if (
        m.tenantId === input.tenantId &&
        m.projectId === input.projectId &&
        m.memberId === input.memberId &&
        m.active
      ) {
        throw new DuplicateResourceError('Member already belongs to this project team');
      }
    }
    const now = new Date();
    const membership: TeamMembership = {
      id: randomUUID(),
      tenantId: input.tenantId,
      projectId: input.projectId,
      requestId: input.requestId,
      memberId: input.memberId,
      roleKey: input.roleKey,
      roleKind: input.roleKind,
      termId: input.termId,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    this.memberships.set(membership.id, membership);
    return membership;
  }

  listTeamMembershipsByProject(tenantId: string, projectId: string): TeamMembership[] {
    return Array.from(this.memberships.values()).filter(
      (m) => m.tenantId === tenantId && m.projectId === projectId && m.active,
    );
  }

  /* --------------------------- Capacity reservations ---------------------- */

  reserveCapacity(input: {
    tenantId: string;
    requestId: string;
    projectId: string;
    memberId: string;
    roleKey: string;
    termId?: string;
  }): CapacityReservation {
    const request = this.findTeamFormationRequestById(input.tenantId, input.requestId);
    if (!request) throw new NotFoundError('Team formation request not found');

    for (const r of this.reservations.values()) {
      if (
        r.tenantId === input.tenantId &&
        r.requestId === input.requestId &&
        r.memberId === input.memberId &&
        !r.released
      ) {
        return r;
      }
    }

    if (request.reservedMembers >= request.maxMembers) {
      throw new CapacityExceededError('Team capacity exceeded');
    }

    const reservation: CapacityReservation = {
      id: randomUUID(),
      tenantId: input.tenantId,
      requestId: input.requestId,
      projectId: input.projectId,
      memberId: input.memberId,
      roleKey: input.roleKey,
      termId: input.termId,
      released: false,
      createdAt: new Date(),
    };
    this.reservations.set(reservation.id, reservation);
    request.reservedMembers += 1;
    request.updatedAt = new Date();
    request.version += 1;
    return reservation;
  }

  releaseCapacityReservation(tenantId: string, reservationId: string): CapacityReservation {
    const reservation = this.reservations.get(reservationId);
    if (!reservation || reservation.tenantId !== tenantId) {
      throw new NotFoundError('Capacity reservation not found');
    }
    if (reservation.released) return reservation;
    reservation.released = true;
    reservation.releasedAt = new Date();
    const request = this.findTeamFormationRequestById(tenantId, reservation.requestId);
    if (request && request.reservedMembers > 0) {
      request.reservedMembers -= 1;
      request.updatedAt = new Date();
      request.version += 1;
    }
    return reservation;
  }

  listCapacityReservationsByRequest(tenantId: string, requestId: string): CapacityReservation[] {
    return Array.from(this.reservations.values()).filter(
      (r) => r.tenantId === tenantId && r.requestId === requestId && !r.released,
    );
  }
}