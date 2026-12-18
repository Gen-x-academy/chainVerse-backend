import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CreateMentorReviewDto } from './dto/create-mentor-review.dto';
import { RespondReviewDto } from './dto/respond-review.dto';
import { ModerationRequestDto } from './dto/moderation-request.dto';
import { MentorReview, MentorReviewDocument, ReviewModerationStatus } from './schemas/mentor-review.schema';

@Injectable()
export class MentorshipReviewsService {
  constructor(@InjectModel(MentorReview.name) private readonly reviewModel: Model<MentorReviewDocument>) {}

  async createReview(reviewerId: string, dto: CreateMentorReviewDto) {
    const existing = await this.reviewModel.findOne({ engagementId: dto.engagementId, reviewerId });
    if (existing) {
      throw new BadRequestException('An active review already exists for this engagement');
    }

    const review = await this.reviewModel.create({
      engagementId: dto.engagementId,
      mentorId: dto.mentorId,
      reviewerId,
      rating: dto.rating,
      comment: dto.comment,
      dimensions: dto.dimensions ?? {},
      moderationStatus: ReviewModerationStatus.VISIBLE,
      editHistory: [],
      audit: { createdBy: reviewerId, createdAt: new Date().toISOString(), action: 'review_created' },
    });
    return review;
  }

  async editReview(reviewId: string, reviewerId: string, dto: CreateMentorReviewDto) {
    const review = await this.reviewModel.findById(reviewId);
    if (!review) throw new NotFoundException('Review not found');
    if (review.reviewerId !== reviewerId) throw new ForbiddenException('Only the reviewer can edit this review');
    if (review.moderationStatus === ReviewModerationStatus.HIDDEN) {
      throw new BadRequestException('Hidden reviews cannot be edited');
    }

    review.editHistory.push({
      previousRating: review.rating,
      previousComment: review.comment ?? null,
      previousDimensions: review.dimensions ?? {},
      editedAt: new Date().toISOString(),
    });
    review.rating = dto.rating;
    review.comment = dto.comment;
    review.dimensions = dto.dimensions ?? {};
    review.audit = { ...(review.audit ?? {}), lastEditedBy: reviewerId, lastEditedAt: new Date().toISOString() };
    await review.save();
    return review;
  }

  async respond(reviewId: string, mentorId: string, dto: RespondReviewDto) {
    const review = await this.reviewModel.findById(reviewId);
    if (!review) throw new NotFoundException('Review not found');
    if (review.mentorId !== mentorId) throw new ForbiddenException('Only the reviewed mentor can respond');
    if (review.response) throw new BadRequestException('A response already exists for this review');

    review.response = {
      mentorId,
      body: dto.body,
      createdAt: new Date(),
    };
    review.audit = { ...(review.audit ?? {}), respondedAt: new Date().toISOString(), respondedBy: mentorId };
    await review.save();
    return review;
  }

  async requestModeration(reviewId: string, mentorId: string, dto: ModerationRequestDto) {
    const review = await this.reviewModel.findById(reviewId);
    if (!review) throw new NotFoundException('Review not found');
    if (review.mentorId !== mentorId) throw new ForbiddenException('Only the reviewed mentor can request moderation');

    // Moderation request does not alter scores silently.
    review.moderationRequested = true;
    review.moderationRequestReason = dto.reason;
    review.moderationStatus =
      review.moderationStatus === ReviewModerationStatus.HIDDEN
        ? ReviewModerationStatus.HIDDEN
        : ReviewModerationStatus.PENDING;
    review.audit = {
      ...(review.audit ?? {}),
      moderationRequestedAt: new Date().toISOString(),
      moderationRequestedBy: mentorId,
    };
    await review.save();
    return { review, scoresAltered: false };
  }

  async hideReview(reviewId: string, moderatorId: string, reason: string) {
    const review = await this.reviewModel.findById(reviewId);
    if (!review) throw new NotFoundException('Review not found');
    review.moderationStatus = ReviewModerationStatus.HIDDEN;
    review.audit = {
      ...(review.audit ?? {}),
      hiddenAt: new Date().toISOString(),
      hiddenBy: moderatorId,
      hiddenReason: reason,
    };
    await review.save();
    return review;
  }

  async listForMentor(mentorId: string) {
    return this.reviewModel
      .find({ mentorId, moderationStatus: ReviewModerationStatus.VISIBLE })
      .sort({ createdAt: -1 })
      .lean();
  }
}
