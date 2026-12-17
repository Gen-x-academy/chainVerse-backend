import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CreateReviewSignalDto } from './dto/create-review-signal.dto';
import { ResolveReviewSignalDto } from './dto/resolve-review-signal.dto';
import { CalculateReputationDto } from './dto/calculate-reputation.dto';
import { IssueCredentialDto } from './dto/issue-credential.dto';
import { RevokeCredentialDto } from './dto/revoke-credential.dto';
import {
  MentorReviewSignal,
  MentorReviewSignalDocument,
  ReviewSignalStatus,
} from './schemas/mentor-review-signal.schema';
import {
  MentorReputationSnapshot,
  MentorReputationSnapshotDocument,
} from './schemas/mentor-reputation-snapshot.schema';
import {
  MentorshipCredential,
  MentorshipCredentialDocument,
  MentorshipCredentialStatus,
} from './schemas/mentorship-credential.schema';

const FORMULA_VERSION = 'mentor-reputation-v1';
const MIN_SAMPLE_SIZE = 3;

@Injectable()
export class MentorshipReputationService {
  constructor(
    @InjectModel(MentorReviewSignal.name)
    private readonly signalModel: Model<MentorReviewSignalDocument>,
    @InjectModel(MentorReputationSnapshot.name)
    private readonly snapshotModel: Model<MentorReputationSnapshotDocument>,
    @InjectModel(MentorshipCredential.name)
    private readonly credentialModel: Model<MentorshipCredentialDocument>,
  ) {}

  /**
   * Records a suspicious review signal. Idempotent per mentor+review+type to avoid duplicate effects on retries.
   * Raw review content is intentionally not accepted or stored.
   */
  async recordReviewSignal(dto: CreateReviewSignalDto) {
    const existing = await this.signalModel.findOne({
      mentorId: dto.mentorId,
      reviewId: dto.reviewId,
      signalType: dto.signalType,
    });
    if (existing) return { signal: existing, idempotent: true };

    const signal = await this.signalModel.create({
      mentorId: dto.mentorId,
      reviewId: dto.reviewId,
      signalType: dto.signalType,
      explanation: dto.explanation,
      confidenceScore: dto.confidenceScore ?? 0,
      status: ReviewSignalStatus.OPEN,
      audit: { createdAt: new Date().toISOString(), action: 'signal_recorded' },
    });
    return { signal, idempotent: false };
  }

  async resolveReviewSignal(signalId: string, dto: ResolveReviewSignalDto) {
    const signal = await this.signalModel.findById(signalId);
    if (!signal) throw new NotFoundException('Review signal not found');
    if (signal.status !== ReviewSignalStatus.OPEN) {
      return { signal, idempotent: true };
    }

    signal.status = dto.status;
    signal.policyAction = dto.policyAction;
    signal.resolvedBy = dto.resolvedBy;
    signal.resolvedAt = new Date();
    signal.audit = {
      ...(signal.audit ?? {}),
      resolvedAt: signal.resolvedAt.toISOString(),
      resolvedBy: dto.resolvedBy,
      status: dto.status,
    };
    await signal.save();
    return { signal, idempotent: false };
  }

  async listReviewSignals(mentorId: string) {
    return this.signalModel.find({ mentorId }).sort({ createdAt: -1 }).lean();
  }

  /**
   * Calculates an explainable, versioned reputation snapshot. Protected attributes are excluded by design.
   * Low-sample results are marked so sparse data is not misleading.
   */
  async calculateReputation(dto: CalculateReputationDto) {
    const lowSample = dto.eligibleReviewCount < MIN_SAMPLE_SIZE;
    const penalty = Math.min(dto.substantiatedPolicyOutcomes ?? 0, 10) * 0.05;
    const reliabilityScore = Math.round(dto.reliabilityRate * 100);
    const reviewComponent = (dto.averageReviewScore / 5) * 70;
    const completionComponent = Math.min(dto.completedEngagementCount, 50) / 50 * 20;
    const reliabilityComponent = dto.reliabilityRate * 10;
    const raw = reviewComponent + completionComponent + reliabilityComponent;
    const reputationScore = lowSample ? 0 : Math.max(0, Math.round((raw - penalty * 100) * 100) / 100);

    const snapshot = await this.snapshotModel.create({
      mentorId: dto.mentorId,
      formulaVersion: FORMULA_VERSION,
      eligibleReviewCount: dto.eligibleReviewCount,
      completedEngagementCount: dto.completedEngagementCount,
      reliabilityScore,
      reputationScore,
      lowSample,
      excludedProtectedAttributes: dto.excludedProtectedAttributes ?? [],
      calculatedAt: new Date(),
      breakdown: {
        reviewComponent: Math.round(reviewComponent * 100) / 100,
        completionComponent: Math.round(completionComponent * 100) / 100,
        reliabilityComponent: Math.round(reliabilityComponent * 100) / 100,
        penaltyApplied: penalty,
        minSampleSize: MIN_SAMPLE_SIZE,
      },
    });

    return snapshot;
  }

  async getLatestReputation(mentorId: string) {
    const snapshot = await this.snapshotModel.findOne({ mentorId }).sort({ calculatedAt: -1 }).lean();
    if (!snapshot) throw new NotFoundException('Reputation snapshot not found');
    return snapshot;
  }

  /**
   * Issues a credential only when completion requirements are met.
   * Idempotent: the same engagement+mentee+program returns the existing credential without duplicating it.
   */
  async issueCredential(dto: IssueCredentialDto) {
    if (!dto.completionRequirementsMet) {
      throw new BadRequestException('Completion requirements must be met before credential issuance');
    }

    const issuanceKey = `${dto.engagementId}:${dto.menteeId}:${dto.program}`;
    const existing = await this.credentialModel.findOne({ issuanceKey });
    if (existing) return { credential: existing, idempotent: true };

    const credential = await this.credentialModel.create({
      mentorId: dto.mentorId,
      menteeId: dto.menteeId,
      engagementId: dto.engagementId,
      program: dto.program,
      outcome: dto.outcome,
      issuedAt: new Date(),
      status: MentorshipCredentialStatus.ACTIVE,
      issuanceKey,
      audit: { issuedAt: new Date().toISOString(), action: 'credential_issued' },
    });

    return { credential, idempotent: false };
  }

  async verifyCredential(credentialId: string) {
    const credential = await this.credentialModel.findById(credentialId).lean();
    if (!credential) throw new NotFoundException('Credential not found');
    return {
      credentialId,
      valid: credential.status === MentorshipCredentialStatus.ACTIVE,
      status: credential.status,
      mentorId: credential.mentorId,
      menteeId: credential.menteeId,
      program: credential.program,
      outcome: credential.outcome,
      issuedAt: credential.issuedAt,
      revokedAt: credential.revokedAt ?? null,
    };
  }

  async revokeCredential(credentialId: string, dto: RevokeCredentialDto) {
    const credential = await this.credentialModel.findById(credentialId);
    if (!credential) throw new NotFoundException('Credential not found');
    if (credential.status === MentorshipCredentialStatus.REVOKED) {
      return { credential, idempotent: true };
    }

    credential.status = MentorshipCredentialStatus.REVOKED;
    credential.revokedAt = new Date();
    credential.revocationReason = dto.reason;
    credential.audit = {
      ...(credential.audit ?? {}),
      revokedAt: credential.revokedAt.toISOString(),
      revokedBy: dto.revokedBy,
      reason: dto.reason,
      action: 'credential_revoked',
    };
    await credential.save();
    return { credential, idempotent: false };
  }
}
