import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { IdempotencyKey } from '../idempotency-key.decorator';
import {
  ChangeMentorshipCredentialDto,
  CreateMentorshipCredentialDto,
  SupersedeMentorshipCredentialDto,
} from './dto/credential.dto';
import { MentorshipCredentialService } from './mentorship-credential.service';

const IDEMPOTENCY_HEADER = {
  name: 'X-Idempotency-Key',
  required: true,
  description:
    'Unique per issuer mutation; retrying the same request replays its stored result.',
};

@ApiTags('Mentorship Credentials')
@UseGuards(JwtAuthGuard)
@Controller('mentorship/credentials')
export class MentorshipCredentialController {
  constructor(private readonly service: MentorshipCredentialService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiOperation({
    summary: 'Issue a credential as an active registered issuer',
  })
  @ApiResponse({ status: 201, description: 'Credential issued' })
  issue(
    @CurrentUser('sub') issuerId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: CreateMentorshipCredentialDto,
  ) {
    return this.service.issue(issuerId, idempotencyKey, dto);
  }

  @Get(':credentialId')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get a credential owned by the active issuer' })
  getOwned(
    @Param('credentialId', new ParseObjectIdPipe()) credentialId: string,
    @CurrentUser('sub') issuerId: string,
  ) {
    return this.service.getOwnedCredential(credentialId, issuerId);
  }

  @Get(':credentialId/history')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the append-only history for an issuer-owned credential',
  })
  getHistory(
    @Param('credentialId', new ParseObjectIdPipe()) credentialId: string,
    @CurrentUser('sub') issuerId: string,
  ) {
    return this.service.getOwnedHistory(credentialId, issuerId);
  }

  @Public()
  @Get(':credentialId/verify')
  @ApiOperation({
    summary: 'Verify status and public history without exposing subject identifiers',
  })
  verify(
    @Param('credentialId', new ParseObjectIdPipe()) credentialId: string,
  ) {
    return this.service.verify(credentialId);
  }

  @Post(':credentialId/revoke')
  @ApiBearerAuth('access-token')
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiOperation({
    summary: 'Irreversibly revoke an active credential for a defined reason',
  })
  revoke(
    @Param('credentialId', new ParseObjectIdPipe()) credentialId: string,
    @CurrentUser('sub') issuerId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: ChangeMentorshipCredentialDto,
  ) {
    return this.service.revoke(credentialId, issuerId, idempotencyKey, dto);
  }

  @Post(':credentialId/supersede')
  @ApiBearerAuth('access-token')
  @ApiHeader(IDEMPOTENCY_HEADER)
  @ApiOperation({
    summary: 'Supersede an incorrect credential with a linked replacement',
  })
  supersede(
    @Param('credentialId', new ParseObjectIdPipe()) credentialId: string,
    @CurrentUser('sub') issuerId: string,
    @IdempotencyKey() idempotencyKey: string,
    @Body() dto: SupersedeMentorshipCredentialDto,
  ) {
    return this.service.supersede(
      credentialId,
      issuerId,
      idempotencyKey,
      dto,
    );
  }
}

@ApiTags('Mentorship Credential Issuers')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.MODERATOR)
@Controller('mentorship/credential-issuers')
export class MentorshipCredentialIssuerController {
  constructor(private readonly service: MentorshipCredentialService) {}

  @Put(':issuerId')
  @ApiOperation({
    summary: 'Register or reactivate an authorized credential issuer',
  })
  register(
    @Param('issuerId') issuerId: string,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.service.registerIssuer(issuerId, adminId);
  }

  @Delete(':issuerId')
  @ApiOperation({ summary: 'Deactivate an authorized credential issuer' })
  deactivate(
    @Param('issuerId') issuerId: string,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.service.deactivateIssuer(issuerId, adminId);
  }
}
