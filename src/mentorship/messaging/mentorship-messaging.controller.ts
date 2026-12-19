import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  FlagMessageDto,
  ListFlagsQueryDto,
  ListMessagesQueryDto,
  ListThreadsQueryDto,
  OpenThreadDto,
  ResolveFlagDto,
  SendMessageDto,
} from './dto/messaging.dto';
import { MentorshipMessagingService } from './mentorship-messaging.service';

/**
 * Authentication comes from the global JwtAuthGuard (every route is private
 * unless marked @Public, and none here are). Authorization is resource-level
 * and lives in MessagingAccessPolicy: participants only, 404 for everyone else.
 *
 * The default global throttle (10/min) is too low for a chat client that
 * polls, so this controller sets its own ceiling.
 */
@ApiTags('Mentorship Messaging')
@ApiBearerAuth('access-token')
@Throttle({ default: { limit: 120, ttl: 60_000 } })
@Controller('mentorship/messaging')
export class MentorshipMessagingController {
  constructor(private readonly messaging: MentorshipMessagingService) {}

  @Post('threads')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Open (or fetch) the conversation for a proposal or engagement',
    description:
      'Idempotent. Only the mentor or mentee can open it, and only while the proposal is open or the engagement is active. An existing thread is always returned to its participants.',
  })
  @ApiResponse({ status: 200, description: 'Thread' })
  @ApiResponse({ status: 404, description: 'MENTOR_MSG_SCOPE_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'MENTOR_MSG_SCOPE_NOT_ACTIVE' })
  openThread(@CurrentUser('sub') userId: string, @Body() dto: OpenThreadDto) {
    return this.messaging.openThread(userId, dto);
  }

  @Get('threads')
  @ApiOperation({
    summary:
      'My conversations (stored status; fetch one thread for live writability)',
  })
  listThreads(
    @CurrentUser('sub') userId: string,
    @Query() query: ListThreadsQueryDto,
  ) {
    return this.messaging.listThreads(userId, query);
  }

  @Get('threads/:threadId')
  @ApiOperation({
    summary: 'One conversation, with live writable / readableUntil',
  })
  @ApiResponse({
    status: 404,
    description:
      'MENTOR_MSG_THREAD_NOT_FOUND (also returned to non-participants)',
  })
  getThread(
    @CurrentUser('sub') userId: string,
    @Param('threadId') threadId: string,
  ) {
    return this.messaging.getThread(userId, threadId);
  }

  @Get('threads/:threadId/messages')
  @ApiOperation({
    summary: 'Messages in stable order (ascending seq)',
    description:
      'Page forward with afterSeq=nextAfterSeq. Closed threads stay readable for the read-only window, then return 410.',
  })
  @ApiResponse({ status: 404, description: 'MENTOR_MSG_THREAD_NOT_FOUND' })
  @ApiResponse({ status: 410, description: 'MENTOR_MSG_THREAD_EXPIRED' })
  listMessages(
    @CurrentUser('sub') userId: string,
    @Param('threadId') threadId: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.messaging.listMessages(userId, threadId, query);
  }

  @Post('threads/:threadId/messages')
  @ApiOperation({
    summary: 'Send a message (idempotent per clientMessageId)',
    description:
      'Retrying with the same clientMessageId and content returns the original message with replayed=true. Reusing it with different content returns 409.',
  })
  @ApiResponse({ status: 201, description: 'Message accepted (or replayed)' })
  @ApiResponse({ status: 404, description: 'MENTOR_MSG_THREAD_NOT_FOUND' })
  @ApiResponse({
    status: 409,
    description: 'MENTOR_MSG_THREAD_CLOSED or MENTOR_MSG_IDEMPOTENCY_CONFLICT',
  })
  @ApiResponse({
    status: 422,
    description:
      'MENTOR_MSG_EMPTY, MENTOR_MSG_ATTACHMENT_REJECTED or MENTOR_MSG_REJECTED_BY_POLICY',
  })
  @ApiResponse({
    status: 503,
    description: 'MENTOR_MSG_DISABLED (kill switch)',
  })
  send(
    @CurrentUser('sub') userId: string,
    @Param('threadId') threadId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.messaging.sendMessage(userId, threadId, dto);
  }

  @Post('threads/:threadId/messages/:messageId/flags')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Report the other participant's message (idempotent per reporter and message)",
  })
  flag(
    @CurrentUser('sub') userId: string,
    @Param('threadId') threadId: string,
    @Param('messageId') messageId: string,
    @Body() dto: FlagMessageDto,
  ) {
    return this.messaging.flagMessage(userId, threadId, messageId, dto);
  }

  @Get('moderation/flags')
  @ApiOperation({
    summary: 'Moderators: review flagged messages',
    description:
      'Admin and moderator roles only. Exposes only messages that were flagged.',
  })
  @ApiResponse({ status: 403, description: 'MENTOR_ACCESS_DENIED' })
  listFlags(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: ListFlagsQueryDto,
  ) {
    return this.messaging.listFlags({ userId, role }, query);
  }

  @Post('moderation/flags/:flagId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Moderators: hide the message or dismiss the flag (idempotent)',
  })
  @ApiResponse({ status: 409, description: 'MENTOR_MSG_FLAG_ALREADY_RESOLVED' })
  resolve(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Param('flagId') flagId: string,
    @Body() dto: ResolveFlagDto,
  ) {
    return this.messaging.resolveFlag({ userId, role }, flagId, dto);
  }
}
