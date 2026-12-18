import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums/role.enum';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { MentorshipSafetyRetentionService } from './mentorship-safety-retention.service';
import { ApplyLegalHoldDto } from './dto/apply-legal-hold.dto';
import { ReleaseLegalHoldDto } from './dto/release-legal-hold.dto';
import { SafetyRecordCategory } from './schemas/safety-legal-hold.schema';

@ApiTags('Mentorship Safety Retention')
@ApiBearerAuth('access-token')
@Controller('mentorship/safety-retention')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MentorshipSafetyRetentionController {
  constructor(private readonly service: MentorshipSafetyRetentionService) {}

  @Get('policy')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Get category-specific retention policy' })
  getPolicy() {
    return this.service.getRetentionPolicy();
  }

  @Post('holds')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Apply a legal hold to a safety record (idempotent)' })
  applyHold(@CurrentUser('sub') actorId: string, @Body() dto: ApplyLegalHoldDto) {
    return this.service.applyHold(actorId, dto);
  }

  @Patch('holds/:id/release')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Release a legal hold (audited)' })
  releaseHold(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: ReleaseLegalHoldDto,
  ) {
    return this.service.releaseHold(id, actorId, dto);
  }

  @Get('holds')
  @Roles(Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'List active legal holds' })
  listHolds(@Query('category') category?: SafetyRecordCategory) {
    return this.service.listActiveHolds(category);
  }
}
