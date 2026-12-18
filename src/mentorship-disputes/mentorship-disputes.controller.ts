import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums/role.enum';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { MentorshipDisputesService } from './mentorship-disputes.service';
import { OpenDisputeDto } from './dto/open-dispute.dto';
import { RespondDisputeDto } from './dto/respond-dispute.dto';
import { ResolveDisputeDto } from './dto/resolve-dispute.dto';

@ApiTags('Mentorship Disputes')
@ApiBearerAuth('access-token')
@Controller('mentorship/disputes')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MentorshipDisputesController {
  constructor(private readonly service: MentorshipDisputesService) {}

  @Post()
  @Roles(Role.STUDENT, Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Open a mentorship dispute case (idempotent)' })
  open(@CurrentUser('sub') actorId: string, @Body() dto: OpenDisputeDto) {
    return this.service.openDispute(actorId, dto);
  }

  @Patch(':id/respond')
  @Roles(Role.STUDENT, Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Submit a respondent response to a dispute case' })
  respond(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: RespondDisputeDto,
  ) {
    return this.service.respondToDispute(id, actorId, dto);
  }

  @Patch(':id/resolve')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Resolve a dispute and record remedy (idempotent)' })
  resolve(@Param('id', new ParseObjectIdPipe()) id: string, @Body() dto: ResolveDisputeDto) {
    return this.service.resolveDispute(id, dto);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Get a dispute case' })
  get(@Param('id', new ParseObjectIdPipe()) id: string) {
    return this.service.getDispute(id);
  }

  @Get('engagement/:engagementId')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'List dispute cases for an engagement' })
  list(@Param('engagementId') engagementId: string) {
    return this.service.listForEngagement(engagementId);
  }
}
