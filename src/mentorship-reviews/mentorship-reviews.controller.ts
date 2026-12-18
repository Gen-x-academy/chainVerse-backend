import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums/role.enum';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import { MentorshipReviewsService } from './mentorship-reviews.service';
import { CreateMentorReviewDto } from './dto/create-mentor-review.dto';
import { RespondReviewDto } from './dto/respond-review.dto';
import { ModerationRequestDto } from './dto/moderation-request.dto';

@ApiTags('Mentorship Reviews')
@ApiBearerAuth('access-token')
@Controller('mentorship/reviews')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MentorshipReviewsController {
  constructor(private readonly service: MentorshipReviewsService) {}

  @Post()
  @Roles(Role.STUDENT)
  @ApiOperation({ summary: 'Create a verified mentor review (one active review per engagement)' })
  create(@CurrentUser('sub') reviewerId: string, @Body() dto: CreateMentorReviewDto) {
    return this.service.createReview(reviewerId, dto);
  }

  @Patch(':id')
  @Roles(Role.STUDENT)
  @ApiOperation({ summary: 'Edit a mentor review (history retained)' })
  edit(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') reviewerId: string,
    @Body() dto: CreateMentorReviewDto,
  ) {
    return this.service.editReview(id, reviewerId, dto);
  }

  @Post(':id/response')
  @Roles(Role.STUDENT, Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Post a single mentor response to a review' })
  respond(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') mentorId: string,
    @Body() dto: RespondReviewDto,
  ) {
    return this.service.respond(id, mentorId, dto);
  }

  @Post(':id/moderation-request')
  @Roles(Role.STUDENT, Role.ADMIN, Role.MODERATOR)
  @ApiOperation({ summary: 'Request moderation for a review without altering scores' })
  requestModeration(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @CurrentUser('sub') mentorId: string,
    @Body() dto: ModerationRequestDto,
  ) {
    return this.service.requestModeration(id, mentorId, dto);
  }

  @Get('mentor/:mentorId')
  @Roles(Role.ADMIN, Role.MODERATOR, Role.STUDENT)
  @ApiOperation({ summary: 'List visible reviews for a mentor' })
  listForMentor(@Param('mentorId') mentorId: string) {
    return this.service.listForMentor(mentorId);
  }
}
