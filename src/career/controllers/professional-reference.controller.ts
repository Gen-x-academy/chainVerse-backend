import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import {
  CreateProfessionalReferenceDto,
  InspectProfessionalReferenceIntentDto,
  ProfessionalReferenceDecisionResultDto,
  ProfessionalReferenceDisclosureDto,
  ProfessionalReferenceViewDto,
  RespondToProfessionalReferenceIntentDto,
} from '../dto/professional-reference.dto';
import { ProfessionalReferenceService } from '../services/professional-reference.service';

@ApiTags('Career References')
@Controller('career/references')
export class ProfessionalReferenceController {
  constructor(private readonly service: ProfessionalReferenceService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Request a professional reference with explicit candidate consent',
  })
  @ApiCreatedResponse({ type: ProfessionalReferenceViewDto })
  create(
    @Body() dto: CreateProfessionalReferenceDto,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.create(dto, { userId, role }, audit);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List my reference requests' })
  @ApiOkResponse({ type: ProfessionalReferenceViewDto, isArray: true })
  listMine(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.service.listMine({ userId, role });
  }

  @Post('intents/inspect')
  @Public()
  @ApiOperation({
    summary: 'Show a referee the exact disclosure covered by a signed intent',
  })
  @ApiOkResponse({ type: ProfessionalReferenceDisclosureDto })
  inspectIntent(@Body() dto: InspectProfessionalReferenceIntentDto) {
    return this.service.inspectIntent(dto.intent);
  }

  @Post('intents/respond')
  @Public()
  @ApiOperation({ summary: 'Accept or decline a reference request' })
  @ApiOkResponse({ type: ProfessionalReferenceDecisionResultDto })
  respond(@Body() dto: RespondToProfessionalReferenceIntentDto) {
    return this.service.respondToIntent(dto.intent, dto.decision);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get one of my reference requests' })
  @ApiOkResponse({ type: ProfessionalReferenceViewDto })
  findMine(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.service.findMine(id, { userId, role });
  }

  @Post(':id/cancel')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Cancel a pending or accepted request (candidate only)' })
  @ApiOkResponse({ type: ProfessionalReferenceViewDto })
  cancel(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.cancel(id, { userId, role }, audit);
  }
}
