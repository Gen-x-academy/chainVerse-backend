import {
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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ListDeadQueryDto } from './dto/outbox.dto';
import { LifecycleNotificationsService } from './lifecycle-notifications.service';

/**
 * Operations API for the notification outbox. Administrators only: every
 * route is private (global JwtAuthGuard) and the service re-checks the role.
 * There is no endpoint to create or send a notification: those come only from
 * domain events, so a caller cannot forge one.
 */
@ApiTags('Mentorship Notification Operations')
@ApiBearerAuth('access-token')
@Controller('mentorship/notifications/outbox')
export class LifecycleNotificationsController {
  constructor(private readonly service: LifecycleNotificationsService) {}

  @Get('stats')
  @ApiOperation({
    summary: 'Backlog by status and how long the oldest pending row has waited',
  })
  @ApiResponse({ status: 403, description: 'MENTOR_ACCESS_DENIED' })
  stats(@CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.stats({ userId, role });
  }

  @Get('dead')
  @ApiOperation({
    summary:
      'Dead-lettered notifications, newest first (ids, kind, channel, machine code)',
  })
  listDead(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: ListDeadQueryDto,
  ) {
    return this.service.listDead({ userId, role }, query.limit);
  }

  @Post(':id/requeue')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Retry a dead-lettered notification (idempotent)',
    description:
      'Also retries one suppressed because the channel was unavailable or the email unverified. A user opt-out is never overridden.',
  })
  @ApiResponse({ status: 404, description: 'MENTOR_NOTIF_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'MENTOR_NOTIF_NOT_REQUEUEABLE' })
  requeue(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.service.requeue({ userId, role }, id);
  }
}
