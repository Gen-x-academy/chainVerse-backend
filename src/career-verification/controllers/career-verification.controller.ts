import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { CareerVerificationService } from '../services/career-verification.service';
import { ReviewVerificationDto, SubmitVerificationDto } from '../dto/career-verification.dto';
import { VerificationSubjectType } from '../schemas/career-verification.schema';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { RolesGuard } from '../../common/guards/roles.guard';

@ApiTags('Career Verification')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('career/verification')
export class CareerVerificationController {
  constructor(private readonly service: CareerVerificationService) {}

  @Post('submit')
  @ApiOperation({ summary: 'Submit candidate/employer verification request (consent + refs only)' })
  submit(@Body() dto: SubmitVerificationDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.submit(dto, { userId, role }, audit);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Post(':id/review')
  @ApiOperation({ summary: 'Review verification request (admin)' })
  review(@Param('id', new ParseObjectIdPipe()) id: string, @Body() dto: ReviewVerificationDto, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string, @AuditActor() audit: AuditContext) {
    return this.service.review(id, dto, { userId, role }, audit);
  }

  @Get('me')
  @ApiOperation({ summary: 'List my verification records' })
  mine(@CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.getMine({ userId, role });
  }

  @Get(':subjectType/:subjectId')
  @ApiOperation({ summary: 'Get verification status for subject (owner/org member/admin)' })
  getForSubject(@Param('subjectType') subjectType: VerificationSubjectType, @Param('subjectId') subjectId: string, @CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.getForSubject(subjectType, subjectId, { userId, role });
  }
}
