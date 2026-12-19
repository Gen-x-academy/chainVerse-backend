import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { EmployerPolicyService } from '../services/employer-policy.service';
import { UpsertEmployerPolicyDto } from '../dto/employer-profile.dto';

@ApiTags('Career Employer Policies')
@Controller('career/employers')
export class EmployerPolicyController {
  constructor(private readonly service: EmployerPolicyService) {}

  @Get(':organizationId/policies/current')
  @ApiOperation({ summary: 'Get current employer hiring policy for organization' })
  getCurrent(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string) {
    return this.service.getCurrent(organizationId);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Get(':organizationId/policies')
  @ApiOperation({ summary: 'List employer policy versions (org owner/admin)' })
  list(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.listVersions(organizationId, { userId, role });
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Post(':organizationId/policies')
  @ApiOperation({ summary: 'Create a new versioned employer hiring policy (org owner/admin)' })
  upsert(@Param('organizationId', new ParseObjectIdPipe()) organizationId: string, @Body() dto: UpsertEmployerPolicyDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.upsert(organizationId, dto, { userId, role }, audit);
  }
}
