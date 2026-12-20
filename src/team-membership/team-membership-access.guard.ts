import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';

export type TeamMembershipOperation =
  | 'join'
  | 'leave'
  | 'remove'
  | 'role-change'
  | 'substitute';

export interface AuthenticatedActor {
  userId: string;
  tenantId: string;
  roles: string[];
  isOwner?: boolean;
}

export interface TeamMembershipPolicyContext {
  operation: TeamMembershipOperation;
  actor: AuthenticatedActor;
  targetUserId?: string;
  targetRole?: string;
  teamOwnerId?: string;
  teamTenantId?: string;
  hasActiveFunding?: boolean;
  hasPendingReview?: boolean;
  isSubstitution?: boolean;
}

export interface TeamMembershipPolicyDecision {
  allowed: boolean;
  reason?: string;
  code?: string;
}

export const TEAM_MEMBERSHIP_POLICY_KEY = 'team_membership_policy';

export interface TeamMembershipPolicyMetadata {
  operations: TeamMembershipOperation[];
  requiredRoles?: string[];
  allowSelf?: boolean;
  allowOwner?: boolean;
  requireSameTenant?: boolean;
}

export const TeamMembershipPolicy = (
  metadata: TeamMembershipPolicyMetadata,
): MethodDecorator & ClassDecorator => {
  return (target: object, key?: string | symbol, descriptor?: PropertyDescriptor) => {
    const targetObj = descriptor ? descriptor.value : target;
    Reflect.defineMetadata(TEAM_MEMBERSHIP_POLICY_KEY, metadata, targetObj as object);
    return descriptor as PropertyDescriptor;
  };
};

const OPERATION_ROLE_POLICY: Record<TeamMembershipOperation, string[]> = {
  join: ['team:member:join', 'team:admin', 'tenant:admin'],
  leave: ['team:member:leave', 'team:admin', 'tenant:admin'],
  remove: ['team:member:remove', 'team:admin', 'tenant:admin'],
  'role-change': ['team:member:role-change', 'team:admin', 'tenant:admin'],
  substitute: ['team:member:substitute', 'team:admin', 'tenant:admin'],
};

@Injectable()
export class TeamMembershipPolicyService {
  evaluate(context: TeamMembershipPolicyContext): TeamMembershipPolicyDecision {
    const { actor, operation } = context;

    if (!actor || !actor.userId) {
      return {
        allowed: false,
        code: 'UNAUTHENTICATED',
        reason: 'Authenticated actor is required.',
      };
    }

    if (!actor.tenantId) {
      return {
        allowed: false,
        code: 'TENANT_REQUIRED',
        reason: 'Actor tenant context is required.',
      };
    }

    if (!Array.isArray(actor.roles) || actor.roles.length === 0) {
      return {
        allowed: false,
        code: 'ROLES_REQUIRED',
        reason: 'Actor roles are required.',
      };
    }

    if (context.teamTenantId && context.teamTenantId !== actor.tenantId) {
      return {
        allowed: false,
        code: 'TENANT_MISMATCH',
        reason: 'Cross-tenant team membership operations are not permitted.',
      };
    }

    const allowedRoles = OPERATION_ROLE_POLICY[operation];
    if (!allowedRoles || allowedRoles.length === 0) {
      return {
        allowed: false,
        code: 'NO_POLICY_DECLARED',
        reason: `No explicit role policy declared for operation "${operation}".`,
      };
    }

    const hasRequiredRole = actor.roles.some((role) => allowedRoles.includes(role));
    if (!hasRequiredRole) {
      return {
        allowed: false,
        code: 'INSUFFICIENT_ROLE',
        reason: `Actor lacks a role permitted for operation "${operation}".`,
      };
    }

    const isSelf = !!context.targetUserId && context.targetUserId === actor.userId;
    const isTeamOwner =
      !!context.teamOwnerId && context.teamOwnerId === actor.userId;

    if (operation === 'leave' && isTeamOwner) {
      return {
        allowed: false,
        code: 'OWNER_CANNOT_LEAVE',
        reason: 'Team owner cannot leave while ownership is retained.',
      };
    }

    if (operation === 'remove' && isTeamOwner) {
      return {
        allowed: false,
        code: 'OWNER_PROTECTED',
        reason: 'Team owner cannot be removed without ownership transfer.',
      };
    }

    if (operation === 'role-change' && isTeamOwner && !actor.isOwner) {
      return {
        allowed: false,
        code: 'OWNER_ROLE_PROTECTED',
        reason: 'Team owner role can only be changed by the owner.',
      };
    }

    if (operation === 'remove' && isSelf) {
      return {
        allowed: false,
        code: 'SELF_REMOVE_NOT_ALLOWED',
        reason: 'Use the leave operation to remove yourself from a team.',
      };
    }

    if (operation === 'substitute' && context.hasActiveFunding) {
      const isAdmin = actor.roles.some((role) =>
        ['team:admin', 'tenant:admin'].includes(role),
      );
      if (!isAdmin) {
        return {
          allowed: false,
          code: 'FUNDING_PROTECTION',
          reason: 'Substitution on a funded team requires an administrative role.',
        };
      }
    }

    if (operation === 'substitute' && context.hasPendingReview) {
      const isAdmin = actor.roles.some((role) =>
        ['team:admin', 'tenant:admin'].includes(role),
      );
      if (!isAdmin) {
        return {
          allowed: false,
          code: 'REVIEW_HISTORY_PROTECTION',
          reason: 'Substitution with pending reviews requires an administrative role.',
        };
      }
    }

    return { allowed: true };
  }

  assertAllowed(context: TeamMembershipPolicyContext): void {
    const decision = this.evaluate(context);
    if (!decision.allowed) {
      throw new ForbiddenException({
        code: decision.code ?? 'FORBIDDEN',
        message: decision.reason ?? 'Team membership operation is not permitted.',
      });
    }
  }
}

@Injectable()
export class TeamMembershipAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policyService: TeamMembershipPolicyService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { actor?: AuthenticatedActor }>();
    const actor = this.resolveActor(request);

    if (!actor) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required for team membership operations.',
      });
    }

    if (!actor.tenantId) {
      throw new ForbiddenException({
        code: 'TENANT_REQUIRED',
        message: 'Tenant context is required for team membership operations.',
      });
    }

    const headerTenantId = this.readHeader(request, 'x-tenant-id');
    if (headerTenantId && headerTenantId !== actor.tenantId) {
      throw new ForbiddenException({
        code: 'TENANT_MISMATCH',
        message: 'x-tenant-id does not match the authenticated actor tenant.',
      });
    }

    const metadata = this.reflector.getAllAndOverride<TeamMembershipPolicyMetadata>(
      TEAM_MEMBERSHIP_POLICY_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!metadata || !metadata.operations || metadata.operations.length === 0) {
      throw new ForbiddenException({
        code: 'NO_POLICY_DECLARED',
        message: 'No explicit team membership policy is declared for this endpoint.',
      });
    }

    if (metadata.requiredRoles && metadata.requiredRoles.length > 0) {
      const hasRole = actor.roles.some((role) => metadata.requiredRoles!.includes(role));
      if (!hasRole) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_ROLE',
          message: 'Actor lacks a role required for this endpoint.',
        });
      }
    }

    const operation = this.resolveOperation(request, metadata);
    if (!operation) {
      throw new ForbiddenException({
        code: 'OPERATION_REQUIRED',
        message: 'A valid team membership operation is required.',
      });
    }

    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const body = (request.body ?? {}) as Record<string, unknown>;

    const targetUserId =
      this.readString(params.userId) ??
      this.readString(params.memberId) ??
      this.readString(body.userId) ??
      this.readString(body.memberId);

    const targetRole =
      this.readString(body.role) ?? this.readString(params.role);

    const teamOwnerId =
      this.readString(params.ownerId) ?? this.readString(body.ownerId);

    const teamTenantId =
      this.readString(params.tenantId) ?? this.readString(body.tenantId);

    const isSelf = !!targetUserId && targetUserId === actor.userId;

    if (isSelf && metadata.allowSelf === false) {
      throw new ForbiddenException({
        code: 'SELF_OPERATION_NOT_ALLOWED',
        message: 'Self-service is not permitted for this operation.',
      });
    }

    if (metadata.allowOwner === false && actor.isOwner) {
      throw new ForbiddenException({
        code: 'OWNER_OPERATION_NOT_ALLOWED',
        message: 'Owner is not permitted to perform this operation.',
      });
    }

    this.policyService.assertAllowed({
      operation,
      actor,
      targetUserId,
      targetRole,
      teamOwnerId,
      teamTenantId,
      hasActiveFunding: this.readBoolean(body.hasActiveFunding),
      hasPendingReview: this.readBoolean(body.hasPendingReview),
      isSubstitution: operation === 'substitute',
    });

    return true;
  }

  private resolveActor(request: Request & { actor?: AuthenticatedActor }): AuthenticatedActor | null {
    const candidate = request.actor ?? (request as unknown as { user?: AuthenticatedActor }).user;
    if (!candidate) {
      return null;
    }

    const userId = this.readString(candidate.userId);
    const tenantId = this.readString(candidate.tenantId);
    const roles = Array.isArray(candidate.roles)
      ? candidate.roles.filter((role): role is string => typeof role === 'string' && role.length > 0)
      : [];

    if (!userId) {
      return null;
    }

    return {
      userId,
      tenantId: tenantId ?? '',
      roles,
      isOwner: candidate.isOwner === true,
    };
  }

  private resolveOperation(
    request: Request,
    metadata: TeamMembershipPolicyMetadata,
  ): TeamMembershipOperation | null {
    const headerOperation = this.readHeader(request, 'x-team-membership-operation');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const bodyOperation = this.readString(body.operation);
    const candidate = (headerOperation ?? bodyOperation) as TeamMembershipOperation | undefined;

    if (candidate && metadata.operations.includes(candidate)) {
      return candidate;
    }

    if (metadata.operations.length === 1) {
      return metadata.operations[0];
    }

    return null;
  }

  private readHeader(request: Request, name: string): string | undefined {
    const value = request.headers?.[name];
    if (Array.isArray(value)) {
      return this.readString(value[0]);
    }
    return this.readString(value);
  }

  private readString(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return undefined;
  }

  private readBoolean(value: unknown): boolean {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'string') {
      return value.toLowerCase() === 'true';
    }
    return false;
  }
}