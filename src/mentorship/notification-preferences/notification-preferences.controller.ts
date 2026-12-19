import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  HistoryQueryDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification-preferences.dto';
import { NotificationPreferencesService } from './notification-preferences.service';

/**
 * Every route is private (global JwtAuthGuard) and acts only on the caller's
 * own preferences: there is no user id in any path, query or body, so reading
 * or changing someone else's preferences is not expressible.
 */
@ApiTags('Mentorship Notification Preferences')
@ApiBearerAuth('access-token')
@Controller('mentorship/notification-preferences')
export class NotificationPreferencesController {
  constructor(private readonly service: NotificationPreferencesService) {}

  @Get('catalog')
  @ApiOperation({
    summary: 'Categories, channels and which notices are mandatory',
    description:
      'Use this to render the settings screen and the mandatory-message disclosure. Locked channels cannot be turned off.',
  })
  catalog() {
    return this.service.getCatalog();
  }

  @Get()
  @ApiOperation({
    summary:
      'My preferences (defaults if never saved; reading does not create a record)',
  })
  get(@CurrentUser('sub') userId: string) {
    return this.service.get(userId);
  }

  @Patch()
  @ApiOperation({
    summary: 'Update my preferences (partial, idempotent)',
    description:
      'Values are absolute. Repeating a request changes nothing and adds no history. Pass expectedVersion to detect concurrent edits.',
  })
  @ApiResponse({
    status: 200,
    description: 'preferences, and changed=false when nothing differed',
  })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 409, description: 'MENTOR_PREF_VERSION_CONFLICT' })
  @ApiResponse({
    status: 422,
    description:
      'MENTOR_PREF_MANDATORY_LOCKED (details.locked lists category, channel and notices)',
  })
  update(
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.service.update(userId, dto);
  }

  @Get('history')
  @ApiOperation({
    summary: 'My recent preference changes, newest first (last 100 kept)',
  })
  history(@CurrentUser('sub') userId: string, @Query() query: HistoryQueryDto) {
    return this.service.history(userId, query);
  }
}
