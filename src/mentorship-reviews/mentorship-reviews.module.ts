import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MentorshipReviewsController } from './mentorship-reviews.controller';
import { MentorshipReviewsService } from './mentorship-reviews.service';
import { MentorReview, MentorReviewSchema } from './schemas/mentor-review.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: MentorReview.name, schema: MentorReviewSchema }])],
  controllers: [MentorshipReviewsController],
  providers: [MentorshipReviewsService],
  exports: [MentorshipReviewsService],
})
export class MentorshipReviewsModule {}
