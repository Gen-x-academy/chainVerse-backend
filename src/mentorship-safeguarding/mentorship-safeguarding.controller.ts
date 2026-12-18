import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums/role.enum';
import { MentorshipSafeguardingService } from './mentorship-safeguarding.service';
import { ReportConcernDto } from './dto/report-concern.dto';
import { TriageCaseDto } from './dto/triage-case.dto';
import { ApplyProtectiveMeasureDto } from './dto/apply-protective-measure.dto';

@ApiTags('Mentorship Safeguarding')
@ApiBearerAuth('access-token')
@Controller('mentorship/safeguarding')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MentorshipSafeguardingController {
  constructor(private readonly service: MentorshipSafeguardingService) {}

  @Post('reports')
  @Roles(Role.STUDENT, Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Report a mentorship conduct concern (returns non-sensitive receipt)' })
  report(@CurrentUser('sub') reporterId: string, @Body() dto: ReportConcernDto) {
    return this.service.reportConcern(reporterId, dto);
  }

  @Patch('cases/:caseNumber/triage')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Triage a safeguarding case' })
  triage(
    @Param('caseNumber') caseNumber: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: TriageCaseDto,
  ) {
    return this.service.triageCase(caseNumber, actorId, dto);
  }

  @Patch('cases/:caseNumber/protective-measures')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Apply protective account measures for a safeguarding case' })
  applyProtectiveMeasure(
    @Param('caseNumber') caseNumber: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: ApplyProtectiveMeasureDto,
  ) {
    return this.service.applyProtectiveMeasure(caseNumber, actorId, dto);
  }

  @Get('cases/:caseNumber')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Get a safeguarding case (restricted)' })
  getCase(@Param('caseNumber') caseNumber: string) {
    return this.service.getCase(caseNumber);
  }
}
