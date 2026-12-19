import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';

export const PROJECT_CHARTER_ROLES_KEY = 'project_charter_roles';
export const PROJECT_CHARTER_TENANT_HEADER = 'x-tenant-id';

export interface ProjectCharterRoleRequirement {
  /** Roles allowed to access the handler. Any one of them satisfies the requirement. */
  roles: string[];
  /** When true, the caller must also be the owner of the charter (set by the handler). */
  requireOwner?: boolean;
}

export interface ProjectCharterActor {
  id: string;
  roles: string[];
  tenantId: string;
}

/**
 * Decorator used to declare the roles required to access a project-charter handler.
 * Handlers without this metadata are denied by default.
 */
export function RequireProjectCharterRoles(
  roles: string[],
  options: { requireOwner?: boolean } = {},
): MethodDecorator & ClassDecorator {
  const requirement: ProjectCharterRoleRequirement = {
    roles,
    requireOwner: options.requireOwner ?? false,
  };

  return ((target: object, key?: string | symbol, descriptor?: PropertyDescriptor) => {
    if (descriptor) {
      Reflect.defineMetadata(PROJECT_CHARTER_ROLES_KEY, requirement, descriptor.value as object);
      return descriptor;
    }
    Reflect.defineMetadata(PROJECT_CHARTER_ROLES_KEY, requirement, target);
    return target;
  }) as MethodDecorator & ClassDecorator;
}

/**
 * Deny-by-default role guard for project charter endpoints.
 *
 * Enforces:
 *  - an authenticated actor on the request,
 *  - a tenant boundary header (`x-tenant-id`) that matches the actor's tenant,
 *  - explicit role metadata on the handler (or its controller); missing metadata denies access,
 *  - optional ownership check when the requirement sets `requireOwner`.
 */
@Injectable()
export class ProjectChartersRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { user?: ProjectCharterActor }>();

    const actor = request.user;
    if (!actor || !actor.id) {
      throw new UnauthorizedException({
        code: 'PROJECT_CHARTER_UNAUTHENTICATED',
        message: 'Authentication is required to access project charters.',
      });
    }

    const tenantHeader = this.extractTenantHeader(request);
    if (!tenantHeader) {
      throw new ForbiddenException({
        code: 'PROJECT_CHARTER_TENANT_HEADER_REQUIRED',
        message: `The ${PROJECT_CHARTER_TENANT_HEADER} header is required.`,
      });
    }

    if (!actor.tenantId || actor.tenantId !== tenantHeader) {
      throw new ForbiddenException({
        code: 'PROJECT_CHARTER_TENANT_MISMATCH',
        message: 'Tenant boundary violation: the tenant header does not match the authenticated actor.',
      });
    }

    const requirement = this.reflector.getAllAndOverride<ProjectCharterRoleRequirement | undefined>(
      PROJECT_CHARTER_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    // Deny-by-default: handlers without explicit role metadata are not accessible.
    if (!requirement || !Array.isArray(requirement.roles) || requirement.roles.length === 0) {
      throw new ForbiddenException({
        code: 'PROJECT_CHARTER_ROLES_NOT_CONFIGURED',
        message: 'Access to this project charter operation is denied by default.',
      });
    }

    const actorRoles = Array.isArray(actor.roles) ? actor.roles : [];
    const hasRole = requirement.roles.some((role) => actorRoles.includes(role));
    if (!hasRole) {
      throw new ForbiddenException({
        code: 'PROJECT_CHARTER_INSUFFICIENT_ROLE',
        message: 'You do not have the required role to perform this project charter operation.',
      });
    }

    if (requirement.requireOwner) {
      const ownerId = this.extractOwnerId(request);
      if (!ownerId || ownerId !== actor.id) {
        throw new ForbiddenException({
          code: 'PROJECT_CHARTER_OWNER_REQUIRED',
          message: 'Only the charter owner may perform this operation.',
        });
      }
    }

    return true;
  }

  private extractTenantHeader(request: Request): string | undefined {
    const raw = request.headers[PROJECT_CHARTER_TENANT_HEADER];
    if (Array.isArray(raw)) {
      return raw[0]?.trim() || undefined;
    }
    if (typeof raw === 'string') {
      return raw.trim() || undefined;
    }
    return undefined;
  }

  private extractOwnerId(request: Request): string | undefined {
    const params = (request.params ?? {}) as Record<string, unknown>;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const candidate = params.ownerId ?? body.ownerId ?? (request as unknown as { charterOwnerId?: string }).charterOwnerId;
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
  }
}