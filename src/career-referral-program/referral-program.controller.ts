import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { EmployerReferralService } from './employer-referral.service';
import {
  AcceptReferralDto,
  AttributeReferralDto,
  ChangeDisclosureDto,
  ChangeProgramStatusDto,
  CreatedReferralDto,
  CreateProgramDto,
  CreateReferralDto,
  InviteDto,
  InvitePreviewDto,
  ModerateProgramDto,
  PageQueryDto,
  ProgramAdminDto,
  ProgramPageDto,
  PublishedProgramDto,
  PublishProgramDto,
  ReferralPageDto,
  ReferralViewDto,
  RejectReferralDto,
  UpdateProgramDto,
} from './referral-program.dto';
import { ReferralProgramService } from './referral-program.service';

const Id = (name: string) => Param(name, new ParseObjectIdPipe());

const ApiErrors = (errors: Record<number, string>) =>
  applyDecorators(
    ...Object.entries(errors).map(([status, codes]) =>
      ApiResponse({ status: Number(status), description: codes }),
    ),
  );

const COMMON_ERRORS = {
  400: 'VAL_* | VAL_EMPLOYER_REFERRAL_TERMS_INVALID',
  401: 'AUTH_*',
  403: 'AUTH_INSUFFICIENT_PERMISSIONS',
  404: 'RES_EMPLOYER_REFERRAL_PROGRAM_NOT_FOUND | RES_EMPLOYER_REFERRAL_NOT_FOUND',
};

@ApiTags('Employer Referral Programs')
@ApiBearerAuth('access-token')
@ApiErrors(COMMON_ERRORS)
@UseGuards(JwtAuthGuard)
@Controller('career/organizations/:organizationId')
export class EmployerReferralAdminController {
  constructor(
    private readonly programs: ReferralProgramService,
    private readonly referrals: EmployerReferralService,
  ) {}

  @Post('referral-programs')
  @ApiOperation({ summary: 'Create a draft program (verified employers)' })
  @ApiCreatedResponse({ type: ProgramAdminDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_IDEMPOTENCY_CONFLICT',
    422: 'BIZ_EMPLOYER_REFERRAL_EMPLOYER_NOT_VERIFIED',
  })
  create(
    @Id('organizationId') organizationId: string,
    @Body() dto: CreateProgramDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.programs.create(organizationId, dto, actor);
  }

  @Get('referral-programs/:programId')
  @ApiOperation({ summary: 'Read the draft and every published version' })
  @ApiOkResponse({ type: ProgramAdminDto })
  get(
    @Id('organizationId') organizationId: string,
    @Id('programId') programId: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.programs.getForAdmin(organizationId, programId, actor);
  }

  @Put('referral-programs/:programId/draft')
  @ApiOperation({ summary: 'Replace the draft; published versions are fixed' })
  @ApiOkResponse({ type: ProgramAdminDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_STALE_REVISION',
    422: 'BIZ_EMPLOYER_REFERRAL_INVALID_STATE',
  })
  update(
    @Id('organizationId') organizationId: string,
    @Id('programId') programId: string,
    @Body() dto: UpdateProgramDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.programs.update(organizationId, programId, dto, actor);
  }

  @Post('referral-programs/:programId/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish the draft as the next immutable version' })
  @ApiOkResponse({ type: ProgramAdminDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_STALE_REVISION',
    422: 'BIZ_EMPLOYER_REFERRAL_EMPLOYER_NOT_VERIFIED | BIZ_EMPLOYER_REFERRAL_REWARD_NOT_FUNDED | BIZ_EMPLOYER_REFERRAL_INVALID_STATE',
  })
  publish(
    @Id('organizationId') organizationId: string,
    @Id('programId') programId: string,
    @Body() dto: PublishProgramDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.programs.publish(
      organizationId,
      programId,
      dto.expectedRevision,
      actor,
    );
  }

  @Post('referral-programs/:programId/status')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pause, resume or close the program' })
  @ApiOkResponse({ type: ProgramAdminDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_STALE_REVISION',
    422: 'BIZ_EMPLOYER_REFERRAL_INVALID_STATE',
  })
  changeStatus(
    @Id('organizationId') organizationId: string,
    @Id('programId') programId: string,
    @Body() dto: ChangeProgramStatusDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.programs.changeStatus(organizationId, programId, dto, actor);
  }

  @Get('employer-referrals')
  @ApiOperation({
    summary: 'List referrals; people are shown only after they agree',
  })
  @ApiOkResponse({ type: ReferralPageDto })
  list(
    @Id('organizationId') organizationId: string,
    @Query() query: PageQueryDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.listForEmployer(organizationId, actor, query);
  }

  @Post('employer-referrals/:referralId/attribute')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm the milestone and credit the referral' })
  @ApiOkResponse({ type: ReferralViewDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_DUPLICATE',
    422: 'BIZ_EMPLOYER_REFERRAL_DISCLOSURE_REQUIRED | BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE | BIZ_EMPLOYER_REFERRAL_INVALID_STATE',
  })
  attribute(
    @Id('organizationId') organizationId: string,
    @Id('referralId') referralId: string,
    @Body() dto: AttributeReferralDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.attribute(organizationId, referralId, dto, actor);
  }
}

@ApiTags('Employer Referral Programs')
@ApiBearerAuth('access-token')
@ApiErrors(COMMON_ERRORS)
@UseGuards(JwtAuthGuard)
@Controller('career')
export class EmployerReferralController {
  constructor(
    private readonly programs: ReferralProgramService,
    private readonly referrals: EmployerReferralService,
  ) {}

  @Get('referral-programs')
  @ApiOperation({ summary: 'List published programs with their terms' })
  @ApiOkResponse({ type: ProgramPageDto })
  listPrograms(@Query() query: PageQueryDto) {
    return this.programs.listPublished(query);
  }

  @Get('referral-programs/:programId')
  @ApiOperation({ summary: 'Read the current published terms' })
  @ApiOkResponse({ type: PublishedProgramDto })
  getProgram(@Id('programId') programId: string) {
    return this.programs.getPublished(programId);
  }

  @Post('referral-programs/:programId/moderation')
  @HttpCode(200)
  @ApiOperation({ summary: 'Moderator: suspend or reinstate a program' })
  @ApiOkResponse({ type: PublishedProgramDto })
  @ApiErrors({ 422: 'BIZ_EMPLOYER_REFERRAL_INVALID_STATE' })
  moderateProgram(
    @Id('programId') programId: string,
    @Body() dto: ModerateProgramDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.programs.moderate(programId, dto, actor);
  }

  @Post('referral-programs/:programId/referrals')
  @ApiOperation({ summary: 'Referrer: create a referral and a signed invite' })
  @ApiCreatedResponse({ type: CreatedReferralDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_STALE_REVISION | BIZ_EMPLOYER_REFERRAL_IDEMPOTENCY_CONFLICT',
    422: 'BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE | BIZ_EMPLOYER_REFERRAL_UNDISCLOSED_CONFLICT | BIZ_EMPLOYER_REFERRAL_CAP_REACHED',
  })
  createReferral(
    @Id('programId') programId: string,
    @Body() dto: CreateReferralDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.create(programId, dto, actor);
  }

  @Get('employer-referrals/sent')
  @ApiOperation({ summary: 'Referrer: my referrals, without the candidate' })
  @ApiOkResponse({ type: ReferralPageDto })
  listMine(@Query() query: PageQueryDto, @AuditActor() actor: AuditContext) {
    return this.referrals.listMine(actor, query);
  }

  @Get('employer-referrals/received')
  @ApiOperation({ summary: 'Candidate: referrals I accepted' })
  @ApiOkResponse({ type: ReferralPageDto })
  listAboutMe(@Query() query: PageQueryDto, @AuditActor() actor: AuditContext) {
    return this.referrals.listAboutMe(actor, query);
  }

  // Invites travel in POST bodies so they never reach URLs or access logs.

  @Post('employer-referrals/invites/inspect')
  @HttpCode(200)
  @ApiOperation({ summary: 'Candidate: review the exact terms of an invite' })
  @ApiOkResponse({ type: InvitePreviewDto })
  inspect(@Body() dto: InviteDto, @AuditActor() actor: AuditContext) {
    return this.referrals.inspect(dto.invite, actor);
  }

  @Post('employer-referrals/invites/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Candidate: consent and choose disclosure' })
  @ApiOkResponse({ type: ReferralViewDto })
  @ApiErrors({
    409: 'BIZ_EMPLOYER_REFERRAL_STALE_REVISION | BIZ_EMPLOYER_REFERRAL_DUPLICATE',
    422: 'BIZ_EMPLOYER_REFERRAL_SELF_REFERRAL | BIZ_EMPLOYER_REFERRAL_UNDISCLOSED_CONFLICT | BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE | BIZ_EMPLOYER_REFERRAL_CAP_REACHED',
  })
  accept(@Body() dto: AcceptReferralDto, @AuditActor() actor: AuditContext) {
    return this.referrals.accept(dto, actor);
  }

  @Post('employer-referrals/invites/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Candidate: decline an invite' })
  @ApiOkResponse({ type: ReferralViewDto })
  decline(@Body() dto: InviteDto, @AuditActor() actor: AuditContext) {
    return this.referrals.decline(dto.invite, actor);
  }

  @Patch('employer-referrals/:referralId/disclosure')
  @ApiOperation({ summary: 'Candidate: show or hide me from the employer' })
  @ApiOkResponse({ type: ReferralViewDto })
  changeDisclosure(
    @Id('referralId') referralId: string,
    @Body() dto: ChangeDisclosureDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.changeDisclosure(
      referralId,
      dto.discloseToEmployer,
      actor,
    );
  }

  @Post('employer-referrals/:referralId/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'Candidate: withdraw consent' })
  @ApiOkResponse({ type: ReferralViewDto })
  @ApiErrors({ 422: 'BIZ_EMPLOYER_REFERRAL_INVALID_STATE' })
  withdraw(
    @Id('referralId') referralId: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.withdraw(referralId, actor);
  }

  @Post('employer-referrals/:referralId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Referrer: cancel a referral' })
  @ApiOkResponse({ type: ReferralViewDto })
  @ApiErrors({ 422: 'BIZ_EMPLOYER_REFERRAL_INVALID_STATE' })
  cancel(
    @Id('referralId') referralId: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.cancel(referralId, actor);
  }

  @Post('employer-referrals/:referralId/moderation')
  @HttpCode(200)
  @ApiOperation({ summary: 'Moderator: reject a referral' })
  @ApiOkResponse({ type: ReferralViewDto })
  @ApiErrors({ 422: 'BIZ_EMPLOYER_REFERRAL_INVALID_STATE' })
  reject(
    @Id('referralId') referralId: string,
    @Body() dto: RejectReferralDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.referrals.reject(referralId, dto.reason, actor);
  }
}
