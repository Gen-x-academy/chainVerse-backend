import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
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
  AttestationStatusDto,
  AttestationVerificationDto,
  AttestationViewDto,
  ModerateAttestationDto,
  PrepareAttestationDto,
  PreparedAttestationDto,
  RevokeByRefereeDto,
  ShareAttestationDto,
  SignAttestationDto,
  SignedAttestationDto,
  VerifyAttestationDto,
} from './career-attestation.dto';
import { CareerAttestationService } from './career-attestation.service';

@ApiTags('Career Reference Attestations')
@ApiResponse({ status: 404, description: 'RES_CAREER_ATTESTATION_NOT_FOUND' })
@UseGuards(JwtAuthGuard)
@Controller('career')
export class CareerAttestationController {
  constructor(private readonly service: CareerAttestationService) {}

  // Intents travel in POST bodies so they never reach URLs or access logs.

  @Post('attestations/prepare')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Referee: draft relationship, claims, reuse and expiry policy',
  })
  @ApiOkResponse({ type: PreparedAttestationDto })
  @ApiResponse({ status: 400, description: 'VAL_CAREER_ATTESTATION_INVALID' })
  @ApiResponse({
    status: 422,
    description: 'BIZ_CAREER_ATTESTATION_INVALID_STATE',
  })
  prepare(@Body() dto: PrepareAttestationDto) {
    return this.service.prepare(dto);
  }

  @Post('attestations/sign')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Referee: consent to and sign the exact version' })
  @ApiOkResponse({ type: SignedAttestationDto })
  @ApiResponse({
    status: 409,
    description: 'BIZ_CAREER_ATTESTATION_STALE_VERSION',
  })
  sign(@Body() dto: SignAttestationDto) {
    return this.service.sign(dto);
  }

  @Post('attestations/revoke')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Referee: revoke a signed attestation' })
  @ApiOkResponse({ type: AttestationStatusDto })
  revoke(@Body() dto: RevokeByRefereeDto) {
    return this.service.revokeByReferee(dto);
  }

  @Post('attestations/verify')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check validity by id and digest; discloses no claims or parties',
  })
  @ApiOkResponse({ type: AttestationVerificationDto })
  verify(@Body() dto: VerifyAttestationDto) {
    return this.service.verify(dto);
  }

  @Get('attestations/me')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Candidate: list signed attestations about me' })
  @ApiOkResponse({ type: [AttestationViewDto] })
  listMine(@AuditActor() actor: AuditContext) {
    return this.service.listMine(actor);
  }

  @Get('attestations/:id')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Candidate: read one attestation and its history' })
  @ApiOkResponse({ type: AttestationViewDto })
  getMine(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.getMine(id, actor);
  }

  @Post('attestations/:id/withdraw')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Candidate: permanently withdraw an attestation' })
  @ApiOkResponse({ type: AttestationStatusDto })
  withdraw(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.withdraw(id, actor);
  }

  @Post('attestations/:id/shares')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Candidate: share with an employer within the reuse policy',
  })
  @ApiOkResponse({ type: AttestationViewDto })
  @ApiResponse({
    status: 422,
    description:
      'BIZ_CAREER_ATTESTATION_REUSE_DENIED | BIZ_CAREER_ATTESTATION_INVALID_STATE',
  })
  share(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: ShareAttestationDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.share(id, dto.organizationId, actor);
  }

  @Delete('attestations/:id/shares/:organizationId')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Candidate: stop sharing with an employer' })
  @ApiOkResponse({ type: AttestationViewDto })
  unshare(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Param('organizationId', new ParseObjectIdPipe()) organizationId: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.unshare(id, organizationId, actor);
  }

  @Get('organizations/:organizationId/attestations/:id')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Employer owner/admin: read an attestation shared with my org',
  })
  @ApiOkResponse({ type: AttestationViewDto })
  @ApiResponse({ status: 403, description: 'AUTH_INSUFFICIENT_PERMISSIONS' })
  readForEmployer(
    @Param('organizationId', new ParseObjectIdPipe()) organizationId: string,
    @Param('id', new ParseObjectIdPipe()) id: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.readForEmployer(organizationId, id, actor);
  }

  @Get('attestations/:id/moderation')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Moderator: audited restricted read' })
  @ApiOkResponse({ type: AttestationViewDto })
  @ApiResponse({ status: 403, description: 'AUTH_INSUFFICIENT_PERMISSIONS' })
  readForModeration(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.readForModeration(id, actor);
  }

  @Post('attestations/:id/moderation')
  @HttpCode(200)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Moderator: suspend, restore or revoke' })
  @ApiOkResponse({ type: AttestationStatusDto })
  @ApiResponse({ status: 403, description: 'AUTH_INSUFFICIENT_PERMISSIONS' })
  moderate(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: ModerateAttestationDto,
    @AuditActor() actor: AuditContext,
  ) {
    return this.service.moderate(id, dto, actor);
  }
}
