import {
  IsString,
  IsNotEmpty,
  IsInt,
  IsOptional,
  Min,
  Max,
  IsEnum,
  IsNumber,
  IsISO8601,
  Length,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ReferralRewardStatus, ReferralDisputeReason } from '../domain/referral-reward-state';
import { RewardRoundingMode } from '../domain/referral-reward-policy';

// ── Programme management ──────────────────────────────────────────────────────

export class UpsertRewardProgrammeDto {
  @ApiProperty({ description: 'Asset code (e.g. USDC, XLM)' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 12)
  assetCode!: string;

  @ApiProperty({ description: 'Asset issuer address; empty string for native' })
  @IsString()
  assetIssuer!: string;

  @ApiProperty({ description: 'Maximum reward per referral (minor units, positive integer)' })
  @IsInt()
  @Min(1)
  maxRewardAmount!: number;

  @ApiProperty({ description: 'Platform fee rate in [0, 1)' })
  @IsNumber()
  @Min(0)
  @Max(0.9999)
  feeRate!: number;

  @ApiProperty({ description: 'Days after confirmed placement before retention condition is tested' })
  @IsInt()
  @Min(0)
  retentionDays!: number;

  @ApiProperty({ description: 'Days after reservation creation before it expires' })
  @IsInt()
  @Min(1)
  expiryDays!: number;

  @ApiProperty({ description: 'Hours after conditions are met before the challenge window closes' })
  @IsInt()
  @Min(0)
  challengeWindowHours!: number;

  @ApiPropertyOptional({ enum: RewardRoundingMode, default: RewardRoundingMode.HALF_EVEN })
  @IsOptional()
  @IsEnum(RewardRoundingMode)
  roundingMode?: RewardRoundingMode;

  @ApiProperty({ description: 'Opaque payer account reference (private — not logged or emitted)' })
  @IsString()
  @IsNotEmpty()
  payerRef!: string;
}

// ── Reward reservation ────────────────────────────────────────────────────────

export class ReserveReferralRewardDto {
  @ApiProperty({ description: 'The referral that triggered this reward (opaque id)' })
  @IsString()
  @IsNotEmpty()
  referralId!: string;

  @ApiProperty({ description: 'Placement aggregate id (prefixed: placement:<uuid>)' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^placement:.+$/, { message: 'placementId must start with placement:' })
  placementId!: string;

  @ApiProperty({ description: 'Candidate aggregate id (prefixed: candidate:<uuid>)' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^candidate:.+$/, { message: 'candidateId must start with candidate:' })
  candidateId!: string;

  @ApiProperty({ description: 'Referee (referrer) user id' })
  @IsString()
  @IsNotEmpty()
  refereeId!: string;

  @ApiProperty({ description: 'Gross reward amount in minor units' })
  @IsInt()
  @Min(1)
  grossAmount!: number;

  @ApiProperty({ description: 'Idempotency key — prevents duplicate reservations on retry' })
  @IsString()
  @IsNotEmpty()
  @Length(8, 128)
  idempotencyKey!: string;

  @ApiPropertyOptional({ description: 'Human-readable reason for creating this reservation' })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  reason?: string;
}

// ── Condition confirmation ────────────────────────────────────────────────────

export class ConfirmPlacementDto {
  @ApiProperty({ description: 'ISO-8601 UTC date-time when placement was confirmed' })
  @IsISO8601()
  confirmedAt!: string;

  @ApiProperty({ description: 'Reason / source of confirmation' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  reason!: string;
}

export class RecordConditionsMetDto {
  @ApiProperty({ description: 'ISO-8601 UTC date-time when conditions were met' })
  @IsISO8601()
  metAt!: string;

  @ApiProperty({ description: 'Reason / evidence summary (never raw PII)' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  reason!: string;
}

// ── Settlement release ────────────────────────────────────────────────────────

export class ReleaseRewardDto {
  @ApiProperty({ description: 'Opaque reference to the payout transaction (private — not emitted)' })
  @IsString()
  @IsNotEmpty()
  transactionRef!: string;

  @ApiProperty({ description: 'Reason for releasing (e.g. challenge window closed)' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  reason!: string;
}

// ── Dispute management ────────────────────────────────────────────────────────

export class OpenDisputeDto {
  @ApiProperty({ enum: ReferralDisputeReason })
  @IsEnum(ReferralDisputeReason)
  reason!: ReferralDisputeReason;

  @ApiProperty({ description: 'Opaque reference to dispute evidence (never inline content)' })
  @IsString()
  @IsNotEmpty()
  evidenceRef!: string;

  @ApiProperty({ description: 'Human-readable dispute summary (no PII)' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  summary!: string;
}

export class ResolveDisputeDto {
  @ApiProperty({ description: 'Resolution rationale (no PII)' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  resolution!: string;

  @ApiProperty({ description: 'Whether to proceed with settlement after resolution' })
  settleAfterResolution!: boolean;
}

// ── Refund ────────────────────────────────────────────────────────────────────

export class RefundRewardDto {
  @ApiProperty({ description: 'Reason for refund (e.g. placement cancelled)' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 500)
  reason!: string;
}

// ── Query ─────────────────────────────────────────────────────────────────────

export class ListRewardsQueryDto {
  @ApiPropertyOptional({ enum: ReferralRewardStatus })
  @IsOptional()
  @IsEnum(ReferralRewardStatus)
  status?: ReferralRewardStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  refereeId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
