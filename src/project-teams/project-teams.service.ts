import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';

/* -------------------------------------------------------------------------- */
/*                                   Types                                    */
/* -------------------------------------------------------------------------- */

export type ProjectTeamStatus =
  | 'DRAFT'
  | 'FORMING'
  | 'INVITING'
  | 'PENDING_ACCEPTANCE'
  | 'ACTIVE'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED';

export type InvitationStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'REVOKED'
  | 'EXPIRED';

export type AcceptanceDecision = 'APPROVE' | 'REJECT';

export type AcceptanceKind = 'MEMBER' | 'SUPERVISOR';

export type BuiltInProjectRole =
  | 'LEAD'
  | 'RESEARCHER'
  | 'DEVELOPER'
  | 'DESIGNER'
  | 'ANALYST'
  | 'WRITER'
  | 'REVIEWER';

export type PermissionScope =
  | 'team:read'
  | 'team:manage'
  | 'team:invite'
  | 'team:accept'
  | 'team:activate'
  | 'role:read'
  | 'role:manage'
  | 'project:read'
  | 'project:link'
  | 'deliverable:write'
  | 'deliverable:review'
  | 'research:write'
  | 'research:review'
  | 'member:remove';

export interface ActorContext {
  userId: string;
  tenantId: string;
  /** Roles granted to the actor within the tenant (deny-by-default). */
  roles?: string[];
  /** Explicit permission scopes granted to the actor within the tenant. */
  permissions?: PermissionScope[];
  /** Whether the actor is an eligible participant (e.g. enrolled student). */
  eligibleParticipant?: boolean;
  /** Whether the actor may act as a project supervisor. */
  supervisor?: boolean;
}

export interface ProjectRoleDefinition {
  id: string;
  tenantId: string;
  key: string;
  name: string;
  builtIn: boolean;
  responsibilities: string[];
  permissionScopes: PermissionScope[];
  createdAt: string;
  updatedAt: string;
}

export interface RequestedRole {
  roleKey: string;
  headcount: number;
  requiredSkills?: string[];
}

export interface TeamFormationRequest {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  description?: string;
  initiatorId: string;
  status: ProjectTeamStatus;
  requestedRoles: RequestedRole[];
  requiredSkills: string[];
  maxMembers: number;
  reservedCapacity: number;
  expiresAt: string;
  termId: string;
  createdAt: string;
  updatedAt: string;
  activatedAt?: string;
  version: number;
}

export interface TeamInvitation {
  id: string;
  tenantId: string;
  teamRequestId: string;
  projectId: string;
  inviteeId: string;
  invitedById: string;
  intendedRoleKey: string;
  terms: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  respondedAt?: string;
}

export interface AcceptanceRecord {
  id: string;
  tenantId: string;
  teamRequestId: string;
  actorId: string;
  kind: AcceptanceKind;
  decision: AcceptanceDecision;
  reason?: string;
  termId: string;
  createdAt: string;
}

export interface TeamMember {
  id: string;
  tenantId: string;
  teamRequestId: string;
  userId: string;
  roleKey: string;
  joinedAt: string;
}

export interface AuditRecord {
  id: string;
  tenantId: string;
  action: string;
  actorId: string;
  targetType: string;
  targetId: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
  metadata?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface CreateTeamFormationRequestInput {
  projectId: string;
  title: string;
  description?: string;
  requestedRoles: RequestedRole[];
  requiredSkills?: string[];
  maxMembers: number;
  expiresAt: string;
  termId: string;
  idempotencyKey?: string;
}

export interface SendInvitationInput {
  teamRequestId: string;
  inviteeId: string;
  intendedRoleKey: string;
  terms: string;
  expiresAt: string;
  idempotencyKey?: string;
}

export interface RecordAcceptanceInput {
  teamRequestId: string;
  kind: AcceptanceKind;
  decision: AcceptanceDecision;
  reason?: string;
  termId: string;
  idempotencyKey?: string;
}

export interface CreateProjectRoleInput {
  key: string;
  name: string;
  responsibilities: string[];
  permissionScopes: PermissionScope[];
}

export interface UpdateProjectRoleInput {
  name?: string;
  responsibilities?: string[];
  permissionScopes?: PermissionScope[];
}

/* -------------------------------------------------------------------------- */
/*                              In-memory stores                              */
/* -------------------------------------------------------------------------- */

interface TenantScoped {
  tenantId: string;
}

@Injectable()
export class ProjectTeamsService {
  private readonly teamRequests = new Map<string, TeamFormationRequest>();
  private readonly invitations = new Map<string, TeamInvitation>();
  private readonly acceptances = new Map<string, AcceptanceRecord>();
  private readonly members = new Map<string, TeamMember>();
  private readonly roles = new Map<string, ProjectRoleDefinition>();
  private readonly auditRecords: AuditRecord[] = [];

  /** Idempotency caches keyed by `${tenantId}:${scope}:${key}`. */
  private readonly idempotency = new Map<string, string>();

  /** Tracks projects that are eligible for team formation. */
  private readonly eligibleProjects = new Map<string, { tenantId: string; termId: string }>();

  /** Tracks current term per tenant. */
  private readonly currentTerms = new Map<string, string>();

  /** Tracks capacity reservations per project. */
  private readonly projectCapacity = new Map<string, { max: number; reserved: number }>();

  constructor() {
    this.seedBuiltInRoles();
  }

  /* ------------------------------------------------------------------------ */
  /*                                Public API                                */
  /* ------------------------------------------------------------------------ */

  /**
   * CAPSTONE-041: Create a project team formation request.
   */
  createTeamFormationRequest(
    actor: ActorContext,
    input: CreateTeamFormationRequestInput,
  ): TeamFormationRequest {
    this.assertTenant(actor);
    this.assertPermission(actor, 'team:manage');

    if (!actor.eligibleParticipant) {
      this.audit(actor, 'team.request.create', 'TeamFormationRequest', input.projectId, 'DENIED');
      throw new ForbiddenException({
        code: 'TEAM_INITIATOR_NOT_ELIGIBLE',
        message: 'Only eligible participants may initiate team formation requests.',
      });
    }

    const idemKey = this.idempotencyKey(actor.tenantId, 'team.request.create', input.idempotencyKey);
    if (idemKey) {
      const existingId = this.idempotency.get(idemKey);
      if (existingId) {
        const existing = this.teamRequests.get(existingId);
        if (existing) return existing;
      }
    }

    this.validateTeamRequestInput(actor, input);

    const now = new Date().toISOString();
    const request: TeamFormationRequest = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      projectId: input.projectId,
      title: input.title.trim(),
      description: input.description?.trim(),
      initiatorId: actor.userId,
      status: 'FORMING',
      requestedRoles: input.requestedRoles.map((r) => ({
        roleKey: r.roleKey,
        headcount: r.headcount,
        requiredSkills: r.requiredSkills ? [...r.requiredSkills] : undefined,
      })),
      requiredSkills: input.requiredSkills ? [...input.requiredSkills] : [],
      maxMembers: input.maxMembers,
      reservedCapacity: 0,
      expiresAt: input.expiresAt,
      termId: input.termId,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    this.teamRequests.set(request.id, request);
    if (idemKey) this.idempotency.set(idemKey, request.id);

    this.audit(actor, 'team.request.create', 'TeamFormationRequest', request.id, 'SUCCESS', {
      projectId: request.projectId,
      termId: request.termId,
    });

    return request;
  }

  /**
   * CAPSTONE-042: Send a scoped invitation to a participant.
   */
  sendInvitation(actor: ActorContext, input: SendInvitationInput): TeamInvitation {
    this.assertTenant(actor);
    this.assertPermission(actor, 'team:invite');

    const idemKey = this.idempotencyKey(actor.tenantId, 'team.invitation.send', input.idempotencyKey);
    if (idemKey) {
      const existingId = this.idempotency.get(idemKey);
      if (existingId) {
        const existing = this.invitations.get(existingId);
        if (existing) return existing;
      }
    }

    const request = this.getTeamRequestOrThrow(actor.tenantId, input.teamRequestId);
    this.assertTeamRequestMutable(request);

    if (request.initiatorId !== actor.userId && !this.hasPermission(actor, 'team:manage')) {
      this.audit(actor, 'team.invitation.send', 'TeamInvitation', request.id, 'DENIED');
      throw new ForbiddenException({
        code: 'TEAM_INVITATION_FORBIDDEN',
        message: 'Only the team initiator or a team manager may send invitations.',
      });
    }

    if (!input.inviteeId || input.inviteeId === actor.userId) {
      throw new BadRequestException({
        code: 'TEAM_INVITATION_INVALID_INVITEE',
        message: 'Invitee must be a distinct participant.',
      });
    }

    if (!input.terms || input.terms.trim().length === 0) {
      throw new BadRequestException({
        code: 'TEAM_INVITATION_TERMS_REQUIRED',
        message: 'Invitation terms are required.',
      });
    }

    this.assertNotExpired(input.expiresAt, 'TEAM_INVITATION_EXPIRED');

    const roleDef = this.findRoleByKey(actor.tenantId, input.intendedRoleKey);
    if (!roleDef) {
      throw new BadRequestException({
        code: 'TEAM_INVITATION_UNKNOWN_ROLE',
        message: `Unknown project role: ${input.intendedRoleKey}`,
      });
    }

    const duplicate = [...this.invitations.values()].find(
      (inv) =>
        inv.tenantId === actor.tenantId &&
        inv.teamRequestId === request.id &&
        inv.inviteeId === input.inviteeId &&
        (inv.status === 'PENDING' || inv.status === 'ACCEPTED'),
    );
    if (duplicate) {
      throw new ConflictException({
        code: 'TEAM_INVITATION_DUPLICATE',
        message: 'An active invitation already exists for this participant.',
      });
    }

    const now = new Date().toISOString();
    const invitation: TeamInvitation = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      teamRequestId: request.id,
      projectId: request.projectId,
      inviteeId: input.inviteeId,
      invitedById: actor.userId,
      intendedRoleKey: input.intendedRoleKey,
      terms: input.terms.trim(),
      status: 'PENDING',
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now,
    };

    this.invitations.set(invitation.id, invitation);
    if (idemKey) this.idempotency.set(idemKey, invitation.id);

    request.status = 'INVITING';
    request.updatedAt = now;
    request.version += 1;

    this.audit(actor, 'team.invitation.send', 'TeamInvitation', invitation.id, 'SUCCESS', {
      teamRequestId: request.id,
      intendedRoleKey: invitation.intendedRoleKey,
    });

    return invitation;
  }

  /**
   * CAPSTONE-043: Record a member or supervisor acceptance decision and
   * atomically activate the team when all required approvals are present.
   */
  recordAcceptance(actor: ActorContext, input: RecordAcceptanceInput): AcceptanceRecord {
    this.assertTenant(actor);

    const idemKey = this.idempotencyKey(actor.tenantId, 'team.acceptance.record', input.idempotencyKey);
    if (idemKey) {
      const existingId = this.idempotency.get(idemKey);
      if (existingId) {
        const existing = this.acceptances.get(existingId);
        if (existing) return existing;
      }
    }

    const request = this.getTeamRequestOrThrow(actor.tenantId, input.teamRequestId);
    this.assertTeamRequestMutable(request);

    if (input.kind === 'SUPERVISOR') {
      if (!actor.supervisor) {
        this.audit(actor, 'team.acceptance.record', 'AcceptanceRecord', request.id, 'DENIED');
        throw new ForbiddenException({
          code: 'TEAM_ACCEPTANCE_SUPERVISOR_REQUIRED',
          message: 'Only an authorized supervisor may record a supervisor decision.',
        });
      }
    } else {
      if (!actor.eligibleParticipant) {
        this.audit(actor, 'team.acceptance.record', 'AcceptanceRecord', request.id, 'DENIED');
        throw new ForbiddenException({
          code: 'TEAM_ACCEPTANCE_NOT_ELIGIBLE',
          message: 'Only eligible participants may record member acceptance decisions.',
        });
      }
    }

    if (input.termId !== request.termId) {
      throw new ConflictException({
        code: 'TEAM_ACCEPTANCE_STALE_TERM',
        message: 'Acceptance must be recorded against the current term.',
      });
    }

    const currentTerm = this.currentTerms.get(actor.tenantId);
    if (currentTerm && currentTerm !== input.termId) {
      throw new ConflictException({
        code: 'TEAM_ACCEPTANCE_STALE_TERM',
        message: 'The team request term is no longer current.',
      });
    }

    const existingDecision = [...this.acceptances.values()].find(
      (a) =>
        a.tenantId === actor.tenantId &&
        a.teamRequestId === request.id &&
        a.actorId === actor.userId &&
        a.kind === input.kind,
    );
    if (existingDecision) {
      throw new ConflictException({
        code: 'TEAM_ACCEPTANCE_DUPLICATE',
        message: 'A decision has already been recorded by this actor.',
      });
    }

    const now = new Date().toISOString();
    const record: AcceptanceRecord = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      teamRequestId: request.id,
      actorId: actor.userId,
      kind: input.kind,
      decision: input.decision,
      reason: input.reason?.trim(),
      termId: input.termId,
      createdAt: now,
    };

    this.acceptances.set(record.id, record);
    if (idemKey) this.idempotency.set(idemKey, record.id);

    if (input.decision === 'REJECT') {
      request.status = 'REJECTED';
      request.updatedAt = now;
      request.version += 1;
      this.audit(actor, 'team.acceptance.record', 'AcceptanceRecord', record.id, 'SUCCESS', {
        decision: 'REJECT',
        kind: input.kind,
      });
      return record;
    }

    this.audit(actor, 'team.acceptance.record', 'AcceptanceRecord', record.id, 'SUCCESS', {
      decision: 'APPROVE',
      kind: input.kind,
    });

    this.tryActivateTeam(actor, request);

    return record;
  }

  /**
   * CAPSTONE-044: Create a custom project role.
   */
  createProjectRole(actor: ActorContext, input: CreateProjectRoleInput): ProjectRoleDefinition {
    this.assertTenant(actor);
    this.assertPermission(actor, 'role:manage');

    if (!input.key || !/^[a-z][a-z0-9_-]{1,31}$/.test(input.key)) {
      throw new BadRequestException({
        code: 'PROJECT_ROLE_INVALID_KEY',
        message: 'Role key must be lowercase alphanumeric with dashes or underscores.',
      });
    }

    if (this.findRoleByKey(actor.tenantId, input.key)) {
      throw new ConflictException({
        code: 'PROJECT_ROLE_DUPLICATE',
        message: `Role key already exists: ${input.key}`,
      });
    }

    this.validateRolePayload(input.name, input.responsibilities, input.permissionScopes);

    const now = new Date().toISOString();
    const role: ProjectRoleDefinition = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      key: input.key,
      name: input.name.trim(),
      builtIn: false,
      responsibilities: input.responsibilities.map((r) => r.trim()).filter(Boolean),
      permissionScopes: [...new Set(input.permissionScopes)],
      createdAt: now,
      updatedAt: now,
    };

    this.roles.set(role.id, role);
    this.audit(actor, 'project.role.create', 'ProjectRoleDefinition', role.id, 'SUCCESS', {
      key: role.key,
    });

    return role;
  }

  /**
   * CAPSTONE-044: List project roles for the tenant.
   */
  listProjectRoles(actor: ActorContext): ProjectRoleDefinition[] {
    this.assertTenant(actor);
    this.assertPermission(actor, 'role:read');

    return [...this.roles.values()].filter((r) => r.tenantId === actor.tenantId);
  }

  /**
   * CAPSTONE-044: Update a custom project role.
   */
  updateProjectRole(
    actor: ActorContext,
    roleId: string,
    input: UpdateProjectRoleInput,
  ): ProjectRoleDefinition {
    this.assertTenant(actor);
    this.assertPermission(actor, 'role:manage');

    const role = this.roles.get(roleId);
    if (!role || role.tenantId !== actor.tenantId) {
      throw new NotFoundException({
        code: 'PROJECT_ROLE_NOT_FOUND',
        message: 'Project role not found.',
      });
    }

    if (role.builtIn) {
      throw new ForbiddenException({
        code: 'PROJECT_ROLE_BUILTIN_IMMUTABLE',
        message: 'Built-in project roles cannot be modified.',
      });
    }

    if (input.name !== undefined || input.responsibilities !== undefined || input.permissionScopes !== undefined) {
      this.validateRolePayload(
        input.name ?? role.name,
        input.responsibilities ?? role.responsibilities,
        input.permissionScopes ?? role.permissionScopes,
      );
    }

    if (input.name !== undefined) role.name = input.name.trim();
    if (input.responsibilities !== undefined) {
      role.responsibilities = input.responsibilities.map((r) => r.trim()).filter(Boolean);
    }
    if (input.permissionScopes !== undefined) {
      role.permissionScopes = [...new Set(input.permissionScopes)];
    }
    role.updatedAt = new Date().toISOString();

    this.audit(actor, 'project.role.update', 'ProjectRoleDefinition', role.id, 'SUCCESS', {
      key: role.key,
    });

    return role;
  }

  /**
   * CAPSTONE-044: Delete a custom project role.
   */
  deleteProjectRole(actor: ActorContext, roleId: string): void {
    this.assertTenant(actor);
    this.assertPermission(actor, 'role:manage');

    const role = this.roles.get(roleId);
    if (!role || role.tenantId !== actor.tenantId) {
      throw new NotFoundException({
        code: 'PROJECT_ROLE_NOT_FOUND',
        message: 'Project role not found.',
      });
    }

    if (role.builtIn) {
      throw new ForbiddenException({
        code: 'PROJECT_ROLE_BUILTIN_IMMUTABLE',
        message: 'Built-in project roles cannot be deleted.',
      });
    }

    this.roles.delete(roleId);
    this.audit(actor, 'project.role.delete', 'ProjectRoleDefinition', roleId, 'SUCCESS', {
      key: role.key,
    });
  }

  /* ------------------------------------------------------------------------ */
  /*                              Internal helpers                            */
  /* ------------------------------------------------------------------------ */

  private seedBuiltInRoles(): void {
    const builtIns: Array<{ key: BuiltInProjectRole; name: string; responsibilities: string[]; scopes: PermissionScope[] }> = [
      {
        key: 'LEAD',
        name: 'Team Lead',
        responsibilities: ['Coordinate team deliverables', 'Represent team to supervisor'],
        scopes: ['team:read', 'team:manage', 'team:invite', 'team:accept', 'project:read', 'deliverable:write'],
      },
      {
        key: 'RESEARCHER',
        name: 'Researcher',
        responsibilities: ['Conduct research', 'Document findings'],
        scopes: ['team:read', 'project:read', 'research:write'],
      },
      {
        key: 'DEVELOPER',
        name: 'Developer',
        responsibilities: ['Implement software components', 'Write tests'],
        scopes: ['team:read', 'project:read', 'deliverable:write'],
      },
      {
        key: 'DESIGNER',
        name: 'Designer',
        responsibilities: ['Design user experience', 'Produce design artifacts'],
        scopes: ['team:read', 'project:read', 'deliverable:write'],
      },
      {
        key: 'ANALYST',
        name: 'Analyst',
        responsibilities: ['Analyze data', 'Produce reports'],
        scopes: ['team:read', 'project:read', 'research:write'],
      },
      {
        key: 'WRITER',
        name: 'Writer',
        responsibilities: ['Draft documentation', 'Edit deliverables'],
        scopes: ['team:read', 'project:read', 'deliverable:write'],
      },
      {
        key: 'REVIEWER',
        name: 'Reviewer',
        responsibilities: ['Review deliverables', 'Provide feedback'],
        scopes: ['team:read', 'project:read', 'deliverable:review', 'research:review'],
      },
    ];

    for (const b of builtIns) {
      const id = randomUUID();
      const now = new Date().toISOString();
      this.roles.set(id, {
        id,
        tenantId: '*',
        key: b.key,
        name: b.name,
        builtIn: true,
        responsibilities: b.responsibilities,
        permissionScopes: b.scopes,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  private validateTeamRequestInput(actor: ActorContext, input: CreateTeamFormationRequestInput): void {
    if (!input.projectId) {
      throw new BadRequestException({
        code: 'TEAM_REQUEST_PROJECT_REQUIRED',
        message: 'A project must be linked to the team formation request.',
      });
    }

    const project = this.eligibleProjects.get(input.projectId);
    if (!project || project.tenantId !== actor.tenantId) {
      throw new BadRequestException({
        code: 'TEAM_REQUEST_PROJECT_NOT_ELIGIBLE',
        message: 'The linked project is not eligible for team formation.',
      });
    }

    if (project.termId !== input.termId) {
      throw new ConflictException({
        code: 'TEAM_REQUEST_STALE_TERM',
        message: 'Team formation must target the current project term.',
      });
    }

    if (!input.title || input.title.trim().length < 3) {
      throw new BadRequestException({
        code: 'TEAM_REQUEST_TITLE_INVALID',
        message: 'Team formation request title is required.',
      });
    }

    if (!Number.isInteger(input.maxMembers) || input.maxMembers < 1 || input.maxMembers > 50) {
      throw new BadRequestException({
        code: 'TEAM_REQUEST_MAX_MEMBERS_INVALID',
        message: 'maxMembers must be an integer between 1 and 50.',
      });
    }

    if (!Array.isArray(input.requestedRoles) || input.requestedRoles.length === 0) {
      throw new BadRequestException({
        code: 'TEAM_REQUEST_ROLES_REQUIRED',
        message: 'At least one requested role is required.',
      });
    }

    let totalHeadcount = 0;
    for (const role of input.requestedRoles) {
      if (!role.roleKey || !this.findRoleByKey(actor.tenantId, role.roleKey)) {
        throw new BadRequestException({
          code: 'TEAM_REQUEST_UNKNOWN_ROLE',
          message: `Unknown project role: ${role.roleKey}`,
        });
      }
      if (!Number.isInteger(role.headcount) || role.headcount < 1) {
        throw new BadRequestException({
          code: 'TEAM_REQUEST_ROLE_HEADCOUNT_INVALID',
          message: 'Requested role headcount must be a positive integer.',
        });
      }
      totalHeadcount += role.headcount;
    }

    if (totalHeadcount > input.maxMembers) {
      throw new BadRequestException({
        code: 'TEAM_REQUEST_HEADCOUNT_EXCEEDS_MAX',
        message: 'Total requested headcount exceeds maxMembers.',
      });
    }

    this.assertNotExpired(input.expiresAt, 'TEAM_REQUEST_EXPIRED');
  }

  private validateRolePayload(
    name: string,
    responsibilities: string[],
    permissionScopes: PermissionScope[],
  ): void {
    if (!name || name.trim().length < 2) {
      throw new BadRequestException({
        code: 'PROJECT_ROLE_NAME_INVALID',
        message: 'Role name is required.',
      });
    }
    if (!Array.isArray(responsibilities) || responsibilities.length === 0) {
      throw new BadRequestException({
        code: 'PROJECT_ROLE_RESPONSIBILITIES_REQUIRED',
        message: 'At least one responsibility is required.',
      });
    }
    if (!Array.isArray(permissionScopes) || permissionScopes.length === 0) {
      throw new BadRequestException({
        code: 'PROJECT_ROLE_SCOPES_REQUIRED',
        message: 'At least one permission scope is required.',
      });
    }
  }

  private tryActivateTeam(actor: ActorContext, request: TeamFormationRequest): void {
    const decisions = [...this.acceptances.values()].filter(
      (a) => a.tenantId === request.tenantId && a.teamRequestId === request.id,
    );

    const hasMemberApproval = decisions.some((d) => d.kind === 'MEMBER' && d.decision === 'APPROVE');
    const hasSupervisorApproval = decisions.some(
      (d) => d.kind === 'SUPERVISOR' && d.decision === 'APPROVE',
    );

    if (!hasMemberApproval || !hasSupervisorApproval) {
      request.status = 'PENDING_ACCEPTANCE';
      request.updatedAt = new Date().toISOString();
      request.version += 1;
      return;
    }

    // Atomic capacity reservation check.
    const capacity = this.projectCapacity.get(request.projectId) ?? {
      max: request.maxMembers,
      reserved: 0,
    };
    const needed = request.maxMembers;
    if (capacity.reserved + needed > capacity.max) {
      throw new ConflictException({
        code: 'TEAM_CAPACITY_EXCEEDED',
        message: 'Project capacity has been exhausted.',
      });
    }

    capacity.reserved += needed;
    this.projectCapacity.set(request.projectId, capacity);

    const now = new Date().toISOString();
    request.status = 'ACTIVE';
    request.reservedCapacity = needed;
    request.activatedAt = now;
    request.updatedAt = now;
    request.version += 1;

    // Materialize members from accepted invitations.
    const acceptedInvites = [...this.invitations.values()].filter(
      (inv) =>
        inv.tenantId === request.tenantId &&
        inv.teamRequestId === request.id &&
        inv.status === 'ACCEPTED',
    );
    for (const inv of acceptedInvites) {
      const member: TeamMember = {
        id: randomUUID(),
        tenantId: request.tenantId,
        teamRequestId: request.id,
        userId: inv.inviteeId,
        roleKey: inv.intendedRoleKey,
        joinedAt: now,
      };
      this.members.set(member.id, member);
    }

    this.audit(actor, 'team.activate', 'TeamFormationRequest', request.id, 'SUCCESS', {
      projectId: request.projectId,
      reservedCapacity: needed,
    });
  }

  private getTeamRequestOrThrow(tenantId: string, teamRequestId: string): TeamFormationRequest {
    const request = this.teamRequests.get(teamRequestId);
    if (!request || request.tenantId !== tenantId) {
      throw new NotFoundException({
        code: 'TEAM_REQUEST_NOT_FOUND',
        message: 'Team formation request not found.',
      });
    }
    return request;
  }

  private assertTeamRequestMutable(request: TeamFormationRequest): void {
    if (request.status === 'ACTIVE' || request.status === 'CANCELLED' || request.status === 'EXPIRED') {
      throw new ConflictException({
        code: 'TEAM_REQUEST_NOT_MUTABLE',
        message: `Team formation request is in terminal state: ${request.status}`,
      });
    }
    if (new Date(request.expiresAt).getTime() < Date.now()) {
      request.status = 'EXPIRED';
      throw new ConflictException({
        code: 'TEAM_REQUEST_EXPIRED',
        message: 'Team formation request has expired.',
      });
    }
  }

  private assertNotExpired(expiresAt: string, code: string): void {
    const ts = new Date(expiresAt).getTime();
    if (Number.isNaN(ts) || ts <= Date.now()) {
      throw new BadRequestException({
        code,
        message: 'Expiry must be a future timestamp.',
      });
    }
  }

  private findRoleByKey(tenantId: string, key: string): ProjectRoleDefinition | undefined {
    return [...this.roles.values()].find(
      (r) => (r.tenantId === tenantId || r.tenantId === '*') && r.key === key,
    );
  }

  private assertTenant(actor: ActorContext): void {
    if (!actor?.tenantId || !actor?.userId) {
      throw new ForbiddenException({
        code: 'TENANT_CONTEXT_REQUIRED',
        message: 'Tenant context is required.',
      });
    }
  }

  private assertPermission(actor: ActorContext, permission: PermissionScope): void {
    if (!this.hasPermission(actor, permission)) {
      this.audit(actor, `permission.${permission}`, 'Actor', actor.userId, 'DENIED');
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: `Missing required permission: ${permission}`,
      });
    }
  }

  private hasPermission(actor: ActorContext, permission: PermissionScope): boolean {
    if (actor.permissions?.includes(permission)) return true;
    if (actor.roles?.includes('TENANT_ADMIN')) return true;
    return false;
  }

  private idempotencyKey(tenantId: string, scope: string, key?: string): string | undefined {
    if (!key) return undefined;
    return `${tenantId}:${scope}:${key}`;
  }

  private audit(
    actor: ActorContext,
    action: string,
    targetType: string,
    targetId: string,
    outcome: 'SUCCESS' | 'DENIED' | 'FAILED',
    metadata?: Record<string, string | number | boolean>,
  ): void {
    this.auditRecords.push({
      id: randomUUID(),
      tenantId: actor.tenantId,
      action,
      actorId: actor.userId,
      targetType,
      targetId,
      outcome,
      metadata,
      createdAt: new Date().toISOString(),
    });
  }
}