import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { CareerProfileService } from '../services/career-profile.service';
import {
  ChangeCareerProfileStatusDto,
  CreateCareerProfileDto,
  ListCareerProfilesQueryDto,
  UpdateCareerProfileDto,
} from '../dto/profile.dto';

@ApiTags('Career Profiles')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('career/profiles')
export class CareerProfileController {
  constructor(private readonly service: CareerProfileService) {}

  @Post()
  @ApiOperation({ summary: 'Create a career profile (candidate/alumni/recruiter)' })
  create(
    @Body() dto: CreateCareerProfileDto,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.create(dto, { userId, role }, audit);
  }

  @Get('me')
  @ApiOperation({ summary: 'List my career profiles' })
  findMine(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: ListCareerProfilesQueryDto,
  ) {
    return this.service.findMine({ userId, role }, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a career profile (owner, authorized org member, or permitted public view)' })
  findOne(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.service.findOne(id, { userId, role });
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update own career profile (versioned, optimistic concurrency)' })
  update(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: UpdateCareerProfileDto,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.update(id, dto, { userId, role }, audit);
  }

  @Post(':id/status')
  @ApiOperation({ summary: 'Transition career profile status with audit reason' })
  changeStatus(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: ChangeCareerProfileStatusDto,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.changeStatus(id, dto, { userId, role }, audit);
  }
}
