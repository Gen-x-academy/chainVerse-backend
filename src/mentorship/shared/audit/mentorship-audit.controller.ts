import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '../../../common/enums/role.enum';
import {
  MentorshipCtx,
  MentorshipRequestContext,
} from '../mentorship-context';
import { MentorshipAuthGuard } from '../mentorship-auth.guard';
import { MentorshipPolicy } from '../mentorship-policy.decorator';
import { MentorshipAuditService } from './mentorship-audit.service';

@ApiTags('Mentorship – Audit')
@ApiBearerAuth('access-token')
@UseGuards(MentorshipAuthGuard)
@Controller('mentorship/audit')
export class MentorshipAuditController {
  constructor(private readonly audit: MentorshipAuditService) {}

  @Get()
  @MentorshipPolicy('audit.list', [Role.ADMIN, Role.MODERATOR])
  @ApiOperation({ summary: 'List tenant-scoped mentorship audit entries' })
  async list(
    @MentorshipCtx() ctx: MentorshipRequestContext,
    @Query('tenantId') tenantId?: string,
    @Query('actorId') actorId?: string,
    @Query('targetType') targetType?: string,
    @Query('targetId') targetId?: string,
    @Query('correlationId') correlationId?: string,
    @Query('limit') limit?: string,
  ) {
    const effectiveTenant = tenantId ?? ctx.tenantId;
    if (!effectiveTenant) {
      throw new Error('MENTOR_AUDIT_TENANT_REQUIRED');
    }
    await this.audit.recordRead(ctx, 'mentorship_audit', effectiveTenant);
    return this.audit.listForTenant(effectiveTenant, {
      actorId,
      targetType,
      targetId,
      correlationId,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get(':tenantId')
  @MentorshipPolicy('audit.list', [Role.ADMIN, Role.MODERATOR])
  @ApiOperation({ summary: 'List audit entries for an explicit tenant' })
  async listByTenant(
    @MentorshipCtx() ctx: MentorshipRequestContext,
    @Param('tenantId') tenantId: string,
  ) {
    if (ctx.tenantId && ctx.tenantId !== tenantId) {
      throw new Error('MENTOR_AUDIT_TENANT_MISMATCH');
    }
    await this.audit.recordRead(ctx, 'mentorship_audit', tenantId);
    return this.audit.listForTenant(tenantId);
  }
}
