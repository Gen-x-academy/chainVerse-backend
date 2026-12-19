import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
  Version,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPreconditionFailedResponse,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { TenantGuard } from '../auth/guards/tenant.guard';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { IdempotencyInterceptor } from '../common/interceptors/idempotency.interceptor';
import { UserRole } from '../users/enums/user-role.enum';

import { AcceptTermVersionDto } from './dto/accept-term-version.dto';
import { CharterListQueryDto } from './dto/charter-list-query.dto';
import { CreateProjectCharterDto } from './dto/create-project-charter.dto';
import { ProjectCharterResponseDto } from './dto/project-charter-response.dto';
import { ProjectCharterSummaryDto } from './dto/project-charter-summary.dto';
import { TransitionCharterLifecycleDto } from './dto/transition-charter-lifecycle.dto';
import { UpdateCharterSectionDto } from './dto/update-charter-section.dto';
import { CharterSection } from './enums/charter-section.enum';
import { ProjectChartersService } from './project-charters.service';

/**
 * REST surface for project charters (CAPSTONE-049).
 *
 * Authorization is deny-by-default: every route requires an authenticated
 * principal, a resolved tenant context and an explicit role grant. Tenant
 * boundaries are enforced by `TenantGuard` and re-validated inside the
 * service layer before any persistence occurs.
 */
@ApiTags('project-charters')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid credentials.' })
@ApiForbiddenResponse({
  description: 'Principal lacks the required role or crosses a tenant boundary.',
})
@ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.' })
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Controller('project-charters')
export class ProjectChartersController {
  constructor(private readonly projectChartersService: ProjectChartersService) {}

  @Post()
  @Version('1')
  @HttpCode(HttpStatus.CREATED)
  @Roles(UserRole.PROJECT_OWNER, UserRole.PROGRAM_MANAGER, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({
    summary: 'Create a project charter',
    description:
      'Creates a draft project charter capturing scope, outcomes, roles, governance, ' +
      'communication, timeline, funding, IP, data, publication and conduct sections. ' +
      'The charter starts in the `draft` lifecycle state.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Client-generated key (UUID v4 recommended). Replaying the same key with an ' +
      'identical payload returns the original response; a differing payload yields 409.',
  })
  @ApiBody({ type: CreateProjectCharterDto })
  @ApiCreatedResponse({
    type: ProjectCharterResponseDto,
    description: 'Charter created in `draft` state.',
  })
  @ApiBadRequestResponse({ description: 'Validation failed for one or more fields.' })
  @ApiConflictResponse({
    description:
      'Idempotency key reused with a different payload, or a charter with the same ' +
      'slug already exists within the tenant.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Referenced project, program or term version does not exist or is not active.',
  })
  async create(
    @Body() dto: CreateProjectCharterDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectCharterResponseDto> {
    return this.projectChartersService.create(dto, user);
  }

  @Get()
  @Version('1')
  @Roles(
    UserRole.PROJECT_OWNER,
    UserRole.PROGRAM_MANAGER,
    UserRole.REVIEWER,
    UserRole.AUDITOR,
    UserRole.ADMIN,
  )
  @ApiOperation({
    summary: 'List project charters',
    description:
      'Returns a paginated, tenant-scoped list of project charter summaries. ' +
      'Sensitive governance and funding fields are omitted from list responses.',
  })
  @ApiQuery({ type: CharterListQueryDto })
  @ApiOkResponse({
    description: 'Paginated charter summaries.',
    type: ProjectCharterSummaryDto,
    isArray: true,
  })
  @ApiBadRequestResponse({ description: 'Invalid pagination or filter parameters.' })
  async findAll(
    @Query() query: CharterListQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ items: ProjectCharterSummaryDto[]; total: number; page: number; limit: number }> {
    return this.projectChartersService.findAll(query, user);
  }

  @Get(':id')
  @Version('1')
  @Roles(
    UserRole.PROJECT_OWNER,
    UserRole.PROGRAM_MANAGER,
    UserRole.REVIEWER,
    UserRole.AUDITOR,
    UserRole.ADMIN,
  )
  @ApiOperation({
    summary: 'Get a project charter',
    description:
      'Returns the full charter including all sections and accepted term versions. ' +
      'Access is restricted to principals within the owning tenant.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: ProjectCharterResponseDto })
  @ApiNotFoundResponse({ description: 'Charter not found within the caller tenant.' })
  async findOne(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectCharterResponseDto> {
    return this.projectChartersService.findOne(id, user);
  }

  @Patch(':id/sections/:section')
  @Version('1')
  @Roles(UserRole.PROJECT_OWNER, UserRole.PROGRAM_MANAGER, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({
    summary: 'Update a charter section',
    description:
      'Replaces the content of a single charter section. Only charters in `draft` or ' +
      '`in_review` state may be edited; stale or invalid lifecycle transitions are rejected.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key used to deduplicate retried writes.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'section', enum: CharterSection })
  @ApiBody({ type: UpdateCharterSectionDto })
  @ApiOkResponse({ type: ProjectCharterResponseDto })
  @ApiBadRequestResponse({ description: 'Unknown section or invalid section payload.' })
  @ApiNotFoundResponse({ description: 'Charter not found within the caller tenant.' })
  @ApiConflictResponse({
    description:
      'Optimistic concurrency conflict (stale `version`) or idempotency key reuse with ' +
      'a different payload.',
  })
  @ApiPreconditionFailedResponse({
    description: 'Charter lifecycle state does not permit section edits.',
  })
  async updateSection(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('section') section: CharterSection,
    @Body() dto: UpdateCharterSectionDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectCharterResponseDto> {
    return this.projectChartersService.updateSection(id, section, dto, user);
  }

  @Post(':id/transitions')
  @Version('1')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.PROJECT_OWNER, UserRole.PROGRAM_MANAGER, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({
    summary: 'Transition charter lifecycle',
    description:
      'Applies a lifecycle transition (e.g. `draft` -> `in_review` -> `approved` -> ' +
      '`active` -> `closed`). Invalid or stale transitions are rejected with a stable ' +
      'error code and the current state in the response body.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key used to deduplicate retried transitions.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: TransitionCharterLifecycleDto })
  @ApiOkResponse({ type: ProjectCharterResponseDto })
  @ApiBadRequestResponse({ description: 'Malformed transition request.' })
  @ApiNotFoundResponse({ description: 'Charter not found within the caller tenant.' })
  @ApiConflictResponse({
    description:
      'Concurrent transition already applied, stale `version`, or idempotency key reuse ' +
      'with a different payload.',
  })
  @ApiPreconditionFailedResponse({
    description:
      'Transition is not permitted from the charter\'s current lifecycle state, or ' +
      'required sections/term acceptances are incomplete.',
  })
  async transitionLifecycle(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: TransitionCharterLifecycleDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectCharterResponseDto> {
    return this.projectChartersService.transitionLifecycle(id, dto, user);
  }

  @Post(':id/term-versions')
  @Version('1')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.PROJECT_OWNER, UserRole.PROGRAM_MANAGER, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  @ApiOperation({
    summary: 'Accept a charter term version',
    description:
      'Records the principal\'s acceptance of a specific versioned charter term ' +
      '(conduct, IP, data, publication, funding). Acceptances are append-only and ' +
      'idempotent per (charter, term, version, principal).',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key used to deduplicate retried acceptances.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ type: AcceptTermVersionDto })
  @ApiOkResponse({ type: ProjectCharterResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid term identifier or version format.' })
  @ApiNotFoundResponse({
    description: 'Charter or referenced term version not found within the caller tenant.',
  })
  @ApiConflictResponse({
    description:
      'Term version already accepted by this principal, or idempotency key reuse with ' +
      'a different payload.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Referenced term version is superseded or not applicable to this charter.',
  })
  async acceptTermVersion(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: AcceptTermVersionDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProjectCharterResponseDto> {
    return this.projectChartersService.acceptTermVersion(id, dto, user);
  }
}