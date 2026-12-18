import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { MentorshipReputationService } from './mentorship-reputation.service';
import { CreateReviewSignalDto } from './dto/create-review-signal.dto';
import { ResolveReviewSignalDto } from './dto/resolve-review-signal.dto';
import { CalculateReputationDto } from './dto/calculate-reputation.dto';
import { IssueCredentialDto } from './dto/issue-credential.dto';
import { RevokeCredentialDto } from './dto/revoke-credential.dto';

@ApiTags('Mentorship Reputation')
@ApiBearerAuth('access-token')
@Controller('mentorship/reputation')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MentorshipReputationController {
  constructor(private readonly service: MentorshipReputationService) {}

  @Post('signals')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Record a suspicious review signal (privacy-limited, no raw content)' })
  recordSignal(@Body() dto: CreateReviewSignalDto) {
    return this.service.recordReviewSignal(dto);
  }

  @Patch('signals/:id/resolve')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Resolve or clear a suspicious review signal' })
  resolveSignal(@Param('id', new ParseObjectIdPipe()) id: string, @Body() dto: ResolveReviewSignalDto) {
    return this.service.resolveReviewSignal(id, dto);
  }

  @Get('signals/:mentorId')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'List review signals for a mentor' })
  listSignals(@Param('mentorId') mentorId: string) {
    return this.service.listReviewSignals(mentorId);
  }

  @Post('calculate')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Calculate a versioned mentor reputation snapshot' })
  calculate(@Body() dto: CalculateReputationDto) {
    return this.service.calculateReputation(dto);
  }

  @Get(':mentorId')
  @Roles(Role.ADMIN, Role.MODERATOR, Role.STUDENT)
  @ApiOperation({ summary: 'Get latest mentor reputation snapshot' })
  getLatest(@Param('mentorId') mentorId: string) {
    return this.service.getLatestReputation(mentorId);
  }

  @Post('credentials')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Issue a mentorship completion credential (idempotent)' })
  issueCredential(@Body() dto: IssueCredentialDto) {
    return this.service.issueCredential(dto);
  }

  @Get('credentials/:id/verify')
  @Roles(Role.ADMIN, Role.MODERATOR, Role.STUDENT)
  @ApiOperation({ summary: 'Verify a mentorship completion credential' })
  verifyCredential(@Param('id', new ParseObjectIdPipe()) id: string) {
    return this.service.verifyCredential(id);
  }

  @Patch('credentials/:id/revoke')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Revoke a mentorship completion credential' })
  revokeCredential(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: RevokeCredentialDto,
  ) {
    return this.service.revokeCredential(id, dto);
  }
}
