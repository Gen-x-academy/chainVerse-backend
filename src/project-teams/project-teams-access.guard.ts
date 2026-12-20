import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * CAPSTONE-041..044 — Project teams authorization.
 *
 * Deny-by-default guard for project-teams routes. Every route must declare the
 * permission scopes it requires via `@RequireProjectTeamPermissions(...)` (or
 * explicitly opt out with `@AllowProjectTeamPublic()`). Requests are rejected
 * unless:
 *   1. an authenticated principal is present on the request,
 *   2. the principal's tenant matches the tenant resolved for the request
 *      (tenant boundaries are enforced, never inferred from the body alone),
 *   3. the principal holds every declared permission scope, either directly
 *      or through a project role definition (lead, researcher, developer,
 *      designer, analyst, writer, reviewer, or custom role).
 *
 * Audit records must never contain private payloads; this guard only records
 * stable identifiers (tenant id, actor id, route, required scopes).
 */

export const PROJECT_TEAM_PERMISSIONS_KEY = 'project-teams:permissions';
export const PROJECT_TEAM_PUBLIC_KEY = 'project-teams:public';
export const PROJECT_TEAM_TENANT_KEY = 'project-teams:tenant';

/** Stable, actionable permission scopes for the project-teams capability. */
export enum ProjectTeamPermission {
  // CAPSTONE-041 — team formation requests
  FORMATION_REQUEST_CREATE = 'project-teams:formation-request:create',
  FORMATION_REQUEST_READ = 'project-teams:formation-request:read',
  FORMATION_REQUEST_CANCEL = 'project-teams:formation-request:cancel',

  // CAPSTONE-042 — invitations
  INVITATION_CREATE = 'project-teams:invitation:create',
  INVITATION_READ = 'project-teams:invitation:read',
  INVITATION_ACCEPT = 'project-teams:invitation:accept',
  INVITATION_DECLINE = 'project-teams:invitation:decline',
  INVITATION_REVOKE = 'project-teams:invitation:revoke',

  // CAPSTONE-043 — mutual acceptance
  ACCEPTANCE_DECIDE = 'project-teams:acceptance:decide',
  ACCEPTANCE_SUPERVISOR_APPROVE = 'project-teams:acceptance:supervisor-approve',
  ACCEPTANCE_READ = 'project-teams:acceptance:read',

  // CAPSTONE-044 — roles and responsibilities
  ROLE_DEFINE = 'project-teams:role:define',
  ROLE_ASSIGN = 'project-teams:role:assign',
  ROLE_READ = 'project-teams:role:read',
}

/** Built-in project roles and the permission scopes they grant. */
export const PROJECT_ROLE_PERMISSIONS: Readonly<
  Record<string, readonly ProjectTeamPermission[]>
> = Object.freeze({
  lead: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_CREATE,
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.FORMATION_REQUEST_CANCEL,
    ProjectTeamPermission.INVITATION_CREATE,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_REVOKE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_DEFINE,
    ProjectTeamPermission.ROLE_ASSIGN,
    ProjectTeamPermission.ROLE_READ,
  ]),
  researcher: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_ACCEPT,
    ProjectTeamPermission.INVITATION_DECLINE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_READ,
  ]),
  developer: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_ACCEPT,
    ProjectTeamPermission.INVITATION_DECLINE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_READ,
  ]),
  designer: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_ACCEPT,
    ProjectTeamPermission.INVITATION_DECLINE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_READ,
  ]),
  analyst: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_ACCEPT,
    ProjectTeamPermission.INVITATION_DECLINE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_READ,
  ]),
  writer: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_ACCEPT,
    ProjectTeamPermission.INVITATION_DECLINE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_READ,
  ]),
  reviewer: Object.freeze([
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.INVITATION_READ,
    ProjectTeamPermission.INVITATION_ACCEPT,
    ProjectTeamPermission.INVITATION_DECLINE,
    ProjectTeamPermission.ACCEPTANCE_DECIDE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.ROLE_READ,
  ]),
});

/** Supervisor approval is granted by the supervisor role, not project roles. */
export const SUPERVISOR_PERMISSIONS: readonly ProjectTeamPermission[] =
  Object.freeze([
    ProjectTeamPermission.ACCEPTANCE_SUPERVISOR_APPROVE,
    ProjectTeamPermission.ACCEPTANCE_READ,
    ProjectTeamPermission.FORMATION_REQUEST_READ,
    ProjectTeamPermission.ROLE_READ,
  ]);

/** Shape of the authenticated principal expected on the request. */
export interface ProjectTeamPrincipal {
  id: string;
  tenantId: string;
  roles?: string[];
  /** Custom project role definitions resolved for this principal. */
  projectRoles?: Array<{
    name: string;
    permissions: string[];
  }>;
  /** Directly granted permission scopes (e.g. from a policy engine). */
  permissions?: string[];
  isSupervisor?: boolean;
}

/** Request augmented with the resolved principal and tenant. */
export interface ProjectTeamRequest {
  user?: ProjectTeamPrincipal;
  tenantId?: string;
  params?: Record<string, string | undefined>;
  query?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  method?: string;
  url?: string;
}

/** Declare the permission scopes required to access a route. */
export const RequireProjectTeamPermissions = (
  ...permissions: ProjectTeamPermission[]
) => SetMetadata(PROJECT_TEAM_PERMISSIONS_KEY, permissions);

/** Explicitly mark a route as public (no authentication required). */
export const AllowProjectTeamPublic = () =>
  SetMetadata(PROJECT_TEAM_PUBLIC_KEY, true);

/**
 * Declare the tenant source for a route. Defaults to the authenticated
 * principal's tenant; routes that accept a tenant identifier in params or
 * headers must declare it so the guard can enforce the boundary.
 */
export const ProjectTeamTenantSource = (
  source: 'principal' | 'params' | 'headers',
  key?: string,
) => SetMetadata(PROJECT_TEAM_TENANT_KEY, { source, key });

@Injectable()
export class ProjectTeamsAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];

    const isPublic = this.reflector.getAllAndOverride<boolean>(
      PROJECT_TEAM_PUBLIC_KEY,
      targets,
    );
    if (isPublic) {
      return true;
    }

    const required = this.reflector.getAllAndOverride<
      ProjectTeamPermission[] | undefined
    >(PROJECT_TEAM_PERMISSIONS_KEY, targets);

    // Deny-by-default: a route without declared permissions is never open.
    if (!required || required.length === 0) {
      throw new ForbiddenException({
        code: 'PROJECT_TEAMS_PERMISSIONS_NOT_DECLARED',
        message:
          'This project-teams route does not declare required permissions.',
      });
    }

    const request = context.switchToHttp().getRequest<ProjectTeamRequest>();
    const principal = request.user;

    if (!principal || !principal.id) {
      throw new UnauthorizedException({
        code: 'PROJECT_TEAMS_AUTHENTICATION_REQUIRED',
        message: 'Authentication is required to access project teams.',
      });
    }

    if (!principal.tenantId) {
      throw new ForbiddenException({
        code: 'PROJECT_TEAMS_TENANT_REQUIRED',
        message: 'A tenant context is required for project-teams access.',
      });
    }

    const tenantSource = this.reflector.getAllAndOverride<
      { source: 'principal' | 'params' | 'headers'; key?: string } | undefined
    >(PROJECT_TEAM_TENANT_KEY, targets);

    const requestedTenantId = this.resolveRequestedTenant(
      request,
      tenantSource,
    );

    if (requestedTenantId && requestedTenantId !== principal.tenantId) {
      throw new ForbiddenException({
        code: 'PROJECT_TEAMS_TENANT_MISMATCH',
        message:
          'The requested tenant does not match the authenticated tenant.',
      });
    }

    const granted = this.resolveGrantedPermissions(principal);
    const missing = required.filter((permission) => !granted.has(permission));

    if (missing.length > 0) {
      throw new ForbiddenException({
        code: 'PROJECT_TEAMS_PERMISSION_DENIED',
        message: 'You do not have permission to perform this action.',
        details: {
          required: required,
          missing,
        },
      });
    }

    return true;
  }

  private resolveRequestedTenant(
    request: ProjectTeamRequest,
    tenantSource?: { source: 'principal' | 'params' | 'headers'; key?: string },
  ): string | undefined {
    if (!tenantSource || tenantSource.source === 'principal') {
      return undefined;
    }

    if (tenantSource.source === 'params') {
      const key = tenantSource.key ?? 'tenantId';
      return request.params?.[key];
    }

    const key = tenantSource.key ?? 'x-tenant-id';
    const headerValue = request.headers?.[key.toLowerCase()];
    if (Array.isArray(headerValue)) {
      return headerValue[0];
    }
    return headerValue;
  }

  private resolveGrantedPermissions(
    principal: ProjectTeamPrincipal,
  ): Set<string> {
    const granted = new Set<string>();

    for (const permission of principal.permissions ?? []) {
      granted.add(permission);
    }

    for (const role of principal.roles ?? []) {
      const normalized = role.toLowerCase();
      const rolePermissions = PROJECT_ROLE_PERMISSIONS[normalized];
      if (rolePermissions) {
        for (const permission of rolePermissions) {
          granted.add(permission);
        }
      }
    }

    if (principal.isSupervisor) {
      for (const permission of SUPERVISOR_PERMISSIONS) {
        granted.add(permission);
      }
    }

    for (const projectRole of principal.projectRoles ?? []) {
      for (const permission of projectRole.permissions ?? []) {
        granted.add(permission);
      }
    }

    return granted;
  }
}