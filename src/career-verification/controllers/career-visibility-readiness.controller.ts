import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { CareerVisibilityService } from '../services/career-visibility.service';
import { CareerReadinessService } from '../services/career-readiness.service';
import { ReadinessInputDto, UpsertVisibilityDto } from '../dto/career-verification.dto';

@ApiTags('Career Visibility & Readiness')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('career')
export class CareerVisibilityReadinessController {
  constructor(private readonly visibility: CareerVisibilityService, private readonly readiness: CareerReadinessService) {}

  @Get('visibility/me')
  @ApiOperation({ summary: 'Get my career visibility settings' })
  getVisibility(@CurrentUser('sub') userId: string) { return this.visibility.getMine(userId); }

  @Put('visibility/me')
  @ApiOperation({ summary: 'Update my career visibility settings' })
  updateVisibility(@CurrentUser('sub') userId: string, @Body() dto: UpsertVisibilityDto, @AuditActor() audit: AuditContext) {
    return this.visibility.upsertMine(userId, dto, audit);
  }

  @Post('readiness/calculate')
  @ApiOperation({ summary: 'Calculate explainable career readiness score (no protected attributes)' })
  calculate(@CurrentUser('sub') userId: string, @Body() dto: ReadinessInputDto, @AuditActor() audit: AuditContext) {
    return this.readiness.compute(userId, dto, audit);
  }
}
