import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { EmployerProfileService } from '../services/employer-profile.service';
import { ChangeEmployerStatusDto, CreateEmployerProfileDto, ListEmployerPublicQueryDto, UpdateEmployerProfileDto, UpsertEmployerBadgeDto } from '../dto/employer-profile.dto';

@ApiTags('Career Employer Profiles')
@Controller('career/employers')
export class EmployerProfileController {
  constructor(private readonly service: EmployerProfileService) {}

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'List public active employer profiles' })
  listPublic(@Query() query: ListEmployerPublicQueryDto) { return this.service.listPublic(query); }

  @Public()
  @Get('public/:id')
  @ApiOperation({ summary: 'Get public employer profile' })
  getPublic(@Param('id', new ParseObjectIdPipe()) id: string) { return this.service.getPublic(id); }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Post()
  @ApiOperation({ summary: 'Create employer profile for an organization (org owner/admin)' })
  create(@Body() dto: CreateEmployerProfileDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.create(dto, { userId, role }, audit);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Get(':id')
  @ApiOperation({ summary: 'Get employer profile for org admin/owner' })
  get(@Param('id', new ParseObjectIdPipe()) id: string, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.getForOrgAdmin(id, { userId, role });
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  @ApiOperation({ summary: 'Update employer profile (org owner/admin)' })
  update(@Param('id', new ParseObjectIdPipe()) id: string, @Body() dto: UpdateEmployerProfileDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.update(id, dto, { userId, role }, audit);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Post(':id/status')
  @ApiOperation({ summary: 'Change employer profile status (suspend/block admin-only)' })
  changeStatus(@Param('id', new ParseObjectIdPipe()) id: string, @Body() dto: ChangeEmployerStatusDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.changeStatus(id, dto, { userId, role }, audit);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Post(':id/badges')
  @ApiOperation({ summary: 'Upsert employer verification badge (platform admin)' })
  upsertBadge(@Param('id', new ParseObjectIdPipe()) id: string, @Body() dto: UpsertEmployerBadgeDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.upsertBadge(id, dto, { userId, role }, audit);
  }
}
