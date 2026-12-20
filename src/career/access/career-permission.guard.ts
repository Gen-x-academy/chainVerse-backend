import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CAREER_ACCESS_ERRORS,
  CareerPermission,
  getCareerGrants,
  isCareerPermission,
  mapPlatformRoleToCareerRole,
} from './career-access';

export const CAREER_PERMISSION_KEY = 'career:permission';

/**
 * Declare the career permission a route requires, e.g.
 * `@RequireCareerPermission('application:review')`.
 * Routes without this metadata are denied by {@link CareerPermissionGuard}.
 */
export const RequireCareerPermission = (permission: CareerPermission) =>
  SetMetadata(CAREER_PERMISSION_KEY, permission);

type CareerGuardRequest = {
  user?: {
    sub?: unknown;
    id?: unknown;
    role?: unknown;
    careerRole?: unknown;
    tenantId?: unknown;
    organizationId?: unknown;
  };
};

function deny(code: string, message: string): never {
  throw new ForbiddenException({ code, message });
}

/**
 * Route-level enforcement of the CAREER-002 matrix.
 *
 * The guard proves the authenticated actor's role holds the required
 * permission and, for tenant-scoped grants, that a tenant boundary is
 * present. It deliberately does not invent resource context: ownership,
 * assignment, tenant-match, and version checks need the loaded
 * resource, so services must still call `assertCareerPermission` with
 * the full context before reading private data or mutating.
 * Authentication (JWT) stays with the existing auth guards — this
 * guard never authenticates anyone.
 */
@Injectable()
export class CareerPermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<unknown>(
      CAREER_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!isCareerPermission(permission)) {
      deny(
        CAREER_ACCESS_ERRORS.PERMISSION_DENIED,
        'Career access is deny-by-default',
      );
    }

    const request =
      context.switchToHttp().getRequest<CareerGuardRequest>() ?? {};
    const user = request.user ?? {};
    const actorId = user.sub ?? user.id;
    if (typeof actorId !== 'string' || actorId.trim().length === 0) {
      deny(CAREER_ACCESS_ERRORS.ACTOR_REQUIRED, 'Authentication required');
    }

    const role = mapPlatformRoleToCareerRole(user.careerRole ?? user.role);
    if (!role) {
      deny(CAREER_ACCESS_ERRORS.ROLE_INVALID, 'Unknown career role');
    }

    const grants = getCareerGrants(role).filter(
      (entry) => entry.permission === permission,
    );
    if (grants.length === 0) {
      deny(
        CAREER_ACCESS_ERRORS.PERMISSION_DENIED,
        'Insufficient career permissions',
      );
    }

    if (grants.every((entry) => entry.scope === 'tenant')) {
      // Only the authenticated principal's own tenant claim counts.
      // Headers and route params are caller-controlled: accepting them
      // would let any actor assert a tenant boundary into existence.
      const tenantId = user.tenantId ?? user.organizationId;
      if (typeof tenantId !== 'string' || tenantId.trim().length === 0) {
        deny(
          CAREER_ACCESS_ERRORS.CONTEXT_REQUIRED,
          'A tenant boundary is required',
        );
      }
    }

    return true;
  }
}
