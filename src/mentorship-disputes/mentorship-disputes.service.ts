import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { OpenDisputeDto } from './dto/open-dispute.dto';
import { RespondDisputeDto } from './dto/respond-dispute.dto';
import { ResolveDisputeDto } from './dto/resolve-dispute.dto';
import {
  DisputeRemedy,
  DisputeStatus,
  MentorshipDispute,
  MentorshipDisputeDocument,
} from './schemas/mentorship-dispute.schema';

const RESPONSE_WINDOW_DAYS = 7;

@Injectable()
export class MentorshipDisputesService {
  constructor(
    @InjectModel(MentorshipDispute.name)
    private readonly disputeModel: Model<MentorshipDisputeDocument>,
  ) {}

  async openDispute(openedBy: string, dto: OpenDisputeDto) {
    if (openedBy === dto.respondentId) {
      throw new BadRequestException('Reporter and respondent must be different participants');
    }

    const existing = await this.disputeModel.findOne({ idempotencyKey: dto.idempotencyKey });
    if (existing) return { dispute: existing, idempotent: true };

    const now = new Date();
    const responseDeadline = new Date(now.getTime() + RESPONSE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const dispute = await this.disputeModel.create({
      openedBy,
      respondentId: dto.respondentId,
      engagementId: dto.engagementId,
      category: dto.category,
      claim: dto.claim,
      evidence: dto.evidence ?? [],
      heldAmount: dto.heldAmount,
      status: DisputeStatus.AWAITING_RESPONSE,
      responseDeadline,
      idempotencyKey: dto.idempotencyKey,
      audit: { openedAt: now.toISOString(), openedBy, action: 'dispute_opened' },
    });

    return { dispute, idempotent: false };
  }

  async respondToDispute(disputeId: string, actorId: string, dto: RespondDisputeDto) {
    const dispute = await this.disputeModel.findById(disputeId);
    if (!dispute) throw new NotFoundException('Dispute not found');
    if (dispute.respondentId !== actorId) {
      throw new ForbiddenException('Only the respondent may submit a response');
    }
    if ([DisputeStatus.RESOLVED, DisputeStatus.CLOSED].includes(dispute.status)) {
      throw new BadRequestException('Resolved disputes cannot accept responses');
    }

    const now = new Date();
    if (now > dispute.responseDeadline) {
      throw new BadRequestException('Response deadline has passed; case follows late-action policy');
    }

    dispute.response = dto.response;
    dispute.status = DisputeStatus.UNDER_REVIEW;
    dispute.audit = { ...(dispute.audit ?? {}), respondedAt: now.toISOString(), respondedBy: actorId };
    await dispute.save();
    return dispute;
  }

  async resolveDispute(disputeId: string, dto: ResolveDisputeDto) {
    const dispute = await this.disputeModel.findById(disputeId);
    if (!dispute) throw new NotFoundException('Dispute not found');
    if ([DisputeStatus.RESOLVED, DisputeStatus.CLOSED].includes(dispute.status)) {
      return { dispute, idempotent: true };
    }

    const amount = dto.remedyAmount ?? 0;
    if (amount < 0 || amount > dispute.heldAmount) {
      throw new BadRequestException('Remedy amount cannot exceed held value');
    }
    if ([DisputeRemedy.REFUND, DisputeRemedy.PARTIAL_REFUND, DisputeRemedy.CREDIT].includes(dto.remedy) && amount <= 0) {
      throw new BadRequestException('Financial remedies require a positive remedy amount');
    }
    if (dto.remedy === DisputeRemedy.PARTIAL_REFUND && amount >= dispute.heldAmount) {
      throw new BadRequestException('Partial refund must be less than held value');
    }

    dispute.status = DisputeStatus.RESOLVED;
    dispute.remedy = dto.remedy;
    dispute.remedyAmount = amount;
    dispute.resolutionReason = dto.resolutionReason;
    dispute.resolvedBy = dto.resolvedBy;
    dispute.resolvedAt = new Date();
    dispute.audit = {
      ...(dispute.audit ?? {}),
      resolvedAt: dispute.resolvedAt.toISOString(),
      resolvedBy: dto.resolvedBy,
      remedy: dto.remedy,
      remedyAmount: amount,
      action: 'dispute_resolved',
    };
    await dispute.save();
    return { dispute, idempotent: false };
  }

  async getDispute(disputeId: string) {
    const dispute = await this.disputeModel.findById(disputeId).lean();
    if (!dispute) throw new NotFoundException('Dispute not found');
    return dispute;
  }

  async listForEngagement(engagementId: string) {
    return this.disputeModel.find({ engagementId }).sort({ createdAt: -1 }).lean();
  }
}
