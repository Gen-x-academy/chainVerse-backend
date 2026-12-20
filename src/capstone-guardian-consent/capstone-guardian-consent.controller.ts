import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CapstoneGuardianConsentService } from './capstone-guardian-consent.service';
import { GuardianConsentActor } from './capstone-guardian-consent.types';
import {
  GrantConsentDto,
  MaterialChangeDto,
  RecordRelationshipDto,
  RecordRequirementDto,
  RevokeConsentDto,
} from './dto/capstone-guardian-consent.dto';

@ApiTags('Capstone Guardian Consent')
@ApiBearerAuth('access-token')
@ApiParam({
  name: 'tenantId',
  description: 'Tenant that owns the consent data',
})
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.MODERATOR, Role.TUTOR, Role.STUDENT)
@Controller('capstone-guardian-consent/tenants/:tenantId')
export class CapstoneGuardianConsentController {
  constructor(private readonly service: CapstoneGuardianConsentService) {}

  @Post('requirements')
  @ApiOperation({
    summary:
      'Record that a participant requires guardian consent (CAPSTONE-051)',
    description:
      'Admin/moderator only. Stores scope codes and a terms hash, never identity evidence.',
  })
  @ApiResponse({ status: 201, description: 'Requirement recorded' })
  @ApiResponse({ status: 403, description: 'AUTH_INSUFFICIENT_PERMISSIONS' })
  @ApiResponse({
    status: 409,
    description: 'RES_ALREADY_EXISTS | BIZ_IDEMPOTENCY_KEY_REUSED',
  })
  recordRequirement(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() dto: RecordRequirementDto,
  ) {
    return this.service.recordRequirement(
      this.actor(tenantId, user),
      tenantId,
      dto,
    );
  }

  @Post('requirements/:requirementId/material-changes')
  @ApiOperation({
    summary: 'Record a material change; earlier grants require re-consent',
    description:
      'Admin/moderator only. Optimistic concurrency via expectedVersion.',
  })
  @ApiResponse({ status: 201, description: 'Material change recorded' })
  @ApiResponse({
    status: 404,
    description: 'RES_GUARDIAN_CONSENT_REQUIREMENT_NOT_FOUND',
  })
  @ApiResponse({ status: 422, description: 'BIZ_GUARDIAN_CONSENT_STALE' })
  recordMaterialChange(
    @Param('tenantId') tenantId: string,
    @Param('requirementId') requirementId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() dto: MaterialChangeDto,
  ) {
    return this.service.recordMaterialChange(
      this.actor(tenantId, user),
      tenantId,
      requirementId,
      dto,
    );
  }

  @Post('relationships')
  @ApiOperation({
    summary: 'Record a verified guardian relationship reference',
    description:
      'Admin/moderator only. Opaque provider reference only — never identity documents or contact details.',
  })
  @ApiResponse({ status: 201, description: 'Relationship reference recorded' })
  @ApiResponse({
    status: 409,
    description: 'RES_ALREADY_EXISTS | BIZ_IDEMPOTENCY_KEY_REUSED',
  })
  recordRelationship(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() dto: RecordRelationshipDto,
  ) {
    return this.service.recordRelationship(
      this.actor(tenantId, user),
      tenantId,
      dto,
    );
  }

  @Get('relationships/:relationshipId')
  @ApiOperation({
    summary: 'Read a guardian relationship reference (minimised)',
  })
  @ApiResponse({
    status: 404,
    description: 'RES_GUARDIAN_RELATIONSHIP_NOT_FOUND',
  })
  getRelationship(
    @Param('tenantId') tenantId: string,
    @Param('relationshipId') relationshipId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.getRelationship(
      this.actor(tenantId, user),
      tenantId,
      relationshipId,
    );
  }

  @Post('consents')
  @ApiOperation({
    summary: 'Grant scoped guardian consent',
    description:
      'Guardian themselves, or admin/moderator recording the attestation. A participant can never self-consent.',
  })
  @ApiResponse({ status: 201, description: 'Consent granted or replayed' })
  @ApiResponse({
    status: 422,
    description:
      'BIZ_GUARDIAN_CONSENT_STALE | BIZ_GUARDIAN_RELATIONSHIP_UNVERIFIED | BIZ_GUARDIAN_SELF_CONSENT_DENIED',
  })
  grantConsent(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() dto: GrantConsentDto,
  ) {
    return this.service.grantConsent(this.actor(tenantId, user), tenantId, dto);
  }

  @Post('consents/:consentId/revoke')
  @ApiOperation({ summary: 'Revoke a guardian consent (reason code only)' })
  @ApiResponse({ status: 201, description: 'Consent revoked' })
  @ApiResponse({ status: 404, description: 'RES_GUARDIAN_CONSENT_NOT_FOUND' })
  revokeConsent(
    @Param('tenantId') tenantId: string,
    @Param('consentId') consentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Body() dto: RevokeConsentDto,
  ) {
    return this.service.revokeConsent(
      this.actor(tenantId, user),
      tenantId,
      consentId,
      dto,
    );
  }

  @Get('consents/:consentId')
  @ApiOperation({ summary: 'Read one consent decision (minimised)' })
  @ApiResponse({ status: 404, description: 'RES_GUARDIAN_CONSENT_NOT_FOUND' })
  getConsent(
    @Param('tenantId') tenantId: string,
    @Param('consentId') consentId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.getConsent(
      this.actor(tenantId, user),
      tenantId,
      consentId,
    );
  }

  @Get('standing')
  @ApiOperation({
    summary: 'Guardian consent standing for a participant on a project',
  })
  @ApiQuery({ name: 'projectId' })
  @ApiQuery({ name: 'participantId' })
  getStanding(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
    @Query('projectId') projectId: string,
    @Query('participantId') participantId: string,
  ) {
    return this.service.getStanding(
      this.actor(tenantId, user),
      tenantId,
      projectId,
      participantId,
    );
  }

  @Get('audit')
  @ApiOperation({
    summary: 'Read guardian consent audit metadata (admin/moderator)',
  })
  audit(
    @Param('tenantId') tenantId: string,
    @CurrentUser() user: Record<string, unknown> | undefined,
  ) {
    return this.service.getAudit(this.actor(tenantId, user), tenantId);
  }

  private actor(
    tenantId: string,
    user: Record<string, unknown> | undefined,
  ): GuardianConsentActor | undefined {
    if (!user) return undefined;
    return {
      actorId: typeof user['sub'] === 'string' ? user['sub'] : '',
      // A tenant claim, when present, must match the path tenant.
      tenantId:
        typeof user['tenantId'] === 'string' ? user['tenantId'] : tenantId,
      roles: typeof user['role'] === 'string' ? [user['role']] : [],
    };
  }
}
