import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuditActor, type AuditContext } from '../common/audit/audit-context';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import {
  DecideDisputeDto,
  DisputePageDto,
  DisputeViewDto,
  FileDisputeDto,
  FileRefereeDisputeDto,
  ListDisputesQueryDto,
  ModerationQueueQueryDto,
  PartyIntentDto,
  RefereeDisputeDto,
  RefereeStatementDto,
  StatementDto,
} from './career-dispute.dto';
import { CareerDisputeService } from './career-dispute.service';

const Id = () => Param('id', new ParseObjectIdPipe());

const ApiErrors = (errors: Record<number, string>) =>
  applyDecorators(
    ...Object.entries(errors).map(([status, codes]) =>
      ApiResponse({ status: Number(status), description: codes }),
    ),
  );

const FILING_ERRORS = {
  409: 'BIZ_CAREER_DISPUTE_ALREADY_FILED | BIZ_CAREER_DISPUTE_SUBJECT_BUSY | BIZ_CAREER_DISPUTE_IDEMPOTENCY_CONFLICT',
  422: 'BIZ_CAREER_DISPUTE_NOT_ALLOWED',
};
const CHANGE_ERRORS = {
  409: 'BIZ_CAREER_DISPUTE_CHANGED | BIZ_CAREER_DISPUTE_IDEMPOTENCY_CONFLICT',
  422: 'BIZ_CAREER_DISPUTE_INVALID_STATE',
};
const COMMON_ERRORS = {
  400: 'VAL_* | VAL_CAREER_DISPUTE_INVALID',
  404: 'RES_CAREER_DISPUTE_NOT_FOUND',
};

@ApiTags('Career Disputes')
@ApiBearerAuth('access-token')
@ApiErrors({ ...COMMON_ERRORS, 403: 'AUTH_INSUFFICIENT_PERMISSIONS' })
@UseGuards(JwtAuthGuard)
@Controller('career/disputes')
export class CareerDisputeController {
  constructor(private readonly service: CareerDisputeService) {}

  @Post()
  @ApiOperation({ summary: 'File a dispute as myself or as my employer' })
  @ApiCreatedResponse({ type: DisputeViewDto })
  @ApiErrors(FILING_ERRORS)
  file(@Body() dto: FileDisputeDto, @AuditActor() actor: AuditContext) {
    return this.service.file(dto, actor);
  }

  @Get()
  @ApiOperation({ summary: 'List disputes I am, or my employer is, part of' })
  @ApiOkResponse({ type: DisputePageDto })
  list(
    @Query() query: ListDisputesQueryDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.listMine(query, actor);
  }

  @Get('moderation/queue')
  @ApiOperation({ summary: 'Moderator: disputes awaiting a decision' })
  @ApiOkResponse({ type: DisputePageDto })
  queue(
    @Query() query: ModerationQueueQueryDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.queue(query, actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Party: read the dispute, decisions and history' })
  @ApiOkResponse({ type: DisputeViewDto })
  get(@Id() id: string, @AuditActor() actor: AuditContext) {
    return this.service.get(id, actor);
  }

  @Post(':id/statements')
  @HttpCode(200)
  @ApiOperation({ summary: 'Party: respond or add a statement' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors(CHANGE_ERRORS)
  addStatement(
    @Id() id: string,
    @Body() dto: StatementDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.addStatement(id, dto, actor);
  }

  @Post(':id/appeal')
  @HttpCode(200)
  @ApiOperation({ summary: 'Party: appeal the first decision, once' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors(CHANGE_ERRORS)
  appeal(
    @Id() id: string,
    @Body() dto: StatementDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.appeal(id, dto, actor);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'Claimant: withdraw before a decision' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors(CHANGE_ERRORS)
  withdraw(@Id() id: string, @AuditActor() actor: AuditContext) {
    return this.service.withdraw(id, actor);
  }

  @Get(':id/moderation')
  @ApiOperation({ summary: 'Moderator: audited read of everything submitted' })
  @ApiOkResponse({ type: DisputeViewDto })
  getForModeration(@Id() id: string, @AuditActor() actor: AuditContext) {
    return this.service.getForModeration(id, actor);
  }

  @Post(':id/decisions')
  @HttpCode(200)
  @ApiOperation({ summary: 'Moderator: decide the dispute or its appeal' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors({
    409: 'BIZ_CAREER_DISPUTE_CHANGED',
    422: 'BIZ_CAREER_DISPUTE_RESPONSE_PENDING | BIZ_CAREER_DISPUTE_EVIDENCE_NOT_SHARED | BIZ_CAREER_DISPUTE_INVALID_STATE',
  })
  decide(
    @Id() id: string,
    @Body() dto: DecideDisputeDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.decide(id, dto, actor);
  }
}

/** Public: each call is authorized by a signed link sent in the POST body. */
@ApiTags('Career Disputes')
@ApiErrors(COMMON_ERRORS)
@Public()
@Controller('career/referee-disputes')
export class RefereeDisputeController {
  constructor(private readonly service: CareerDisputeService) {}

  @Post()
  @ApiOperation({ summary: 'Referee: file a dispute using the reference link' })
  @ApiCreatedResponse({ type: RefereeDisputeDto })
  @ApiErrors(FILING_ERRORS)
  file(@Body() dto: FileRefereeDisputeDto) {
    return this.service.fileAsReferee(dto);
  }

  @Post('view')
  @HttpCode(200)
  @ApiOperation({ summary: 'Referee: read the dispute' })
  @ApiOkResponse({ type: DisputeViewDto })
  get(@Body() dto: PartyIntentDto) {
    return this.service.getAsReferee(dto.partyIntent);
  }

  @Post('statements')
  @HttpCode(200)
  @ApiOperation({ summary: 'Referee: respond or add a statement' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors(CHANGE_ERRORS)
  addStatement(@Body() dto: RefereeStatementDto) {
    return this.service.addStatementAsReferee(dto.partyIntent, dto, false);
  }

  @Post('appeal')
  @HttpCode(200)
  @ApiOperation({ summary: 'Referee: appeal the first decision, once' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors(CHANGE_ERRORS)
  appeal(@Body() dto: RefereeStatementDto) {
    return this.service.addStatementAsReferee(dto.partyIntent, dto, true);
  }

  @Post('withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'Referee: withdraw before a decision' })
  @ApiOkResponse({ type: DisputeViewDto })
  @ApiErrors(CHANGE_ERRORS)
  withdraw(@Body() dto: PartyIntentDto) {
    return this.service.withdrawAsReferee(dto.partyIntent);
  }
}
