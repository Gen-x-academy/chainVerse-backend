import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { OrganizationRole } from '../common/enums/organization-role.enum';
import {
  DuplicateHandling,
  ProgramStatus,
  ReferralConflict,
  ReferralReason,
  ReferralStatus,
  ReferrerAudience,
  RewardMilestone,
} from './referral-program.domain';

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,80}$/;

export class EligibleRoleDto {
  @ApiProperty({ description: "One of the employer's active opportunity ids" })
  @IsString()
  @Length(1, 120)
  opportunityId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  opportunityVersion!: number;

  @ApiProperty({ maxLength: 160 })
  @Trim()
  @IsString()
  @Length(1, 160)
  title!: string;
}

export class ReferrerRulesDto {
  @ApiProperty({ enum: ReferrerAudience })
  @IsEnum(ReferrerAudience)
  audience!: ReferrerAudience;

  @ApiProperty({ minimum: 1, maximum: 50 })
  @IsInt()
  @Min(1)
  @Max(50)
  maxOpenPerReferrer!: number;
}

export class RewardConditionsDto {
  @ApiProperty({ enum: RewardMilestone })
  @IsEnum(RewardMilestone)
  milestone!: RewardMilestone;

  @ApiProperty({ minimum: 0, maximum: 365 })
  @IsInt()
  @Min(0)
  @Max(365)
  retentionDays!: number;

  @ApiProperty({
    minimum: 0,
    description: 'Integer minor units. 0 = no payment.',
  })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  amount!: number;

  @ApiPropertyOptional({ description: 'Required when amount is above 0' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{1,12}$/)
  assetCode?: string;
}

export class ProgramExclusionsDto {
  @ApiProperty({ enum: OrganizationRole, isArray: true })
  @IsArray()
  @ArrayUnique()
  @IsEnum(OrganizationRole, { each: true })
  organizationRoles!: OrganizationRole[];

  @ApiProperty({
    enum: ReferralConflict,
    isArray: true,
    description: 'Conflicts that bar a referral even when disclosed',
  })
  @IsArray()
  @ArrayUnique()
  @IsEnum(ReferralConflict, { each: true })
  conflicts!: ReferralConflict[];

  @ApiProperty({
    minimum: 0,
    maximum: 730,
    description: 'Days after an attributed referral to this employer',
  })
  @IsInt()
  @Min(0)
  @Max(730)
  candidateCooldownDays!: number;
}

export class ProgramTermsDto {
  @ApiProperty({ maxLength: 160 })
  @Trim()
  @IsString()
  @Length(3, 160)
  name!: string;

  @ApiProperty({ maxLength: 5000, description: 'Published to everyone' })
  @Trim()
  @IsString()
  @Length(20, 5000)
  termsText!: string;

  @ApiProperty({ type: [EligibleRoleDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique((role: EligibleRoleDto) => role?.opportunityId)
  @ValidateNested({ each: true })
  @Type(() => EligibleRoleDto)
  eligibleRoles!: EligibleRoleDto[];

  @ApiProperty({ type: ReferrerRulesDto })
  @ValidateNested()
  @Type(() => ReferrerRulesDto)
  @IsDefined()
  referrerRules!: ReferrerRulesDto;

  @ApiProperty({ minimum: 1, maximum: 365 })
  @IsInt()
  @Min(1)
  @Max(365)
  attributionWindowDays!: number;

  @ApiProperty({ enum: DuplicateHandling })
  @IsEnum(DuplicateHandling)
  duplicateHandling!: DuplicateHandling;

  @ApiProperty({ type: RewardConditionsDto })
  @ValidateNested()
  @Type(() => RewardConditionsDto)
  @IsDefined()
  reward!: RewardConditionsDto;

  @ApiProperty({
    minimum: 1,
    maximum: 1000,
    description: 'Cap on accepted plus attributed referrals',
  })
  @IsInt()
  @Min(1)
  @Max(1000)
  maxReferrals!: number;

  @ApiProperty({ type: ProgramExclusionsDto })
  @ValidateNested()
  @Type(() => ProgramExclusionsDto)
  @IsDefined()
  exclusions!: ProgramExclusionsDto;
}

export class CreateProgramDto extends ProgramTermsDto {
  @ApiProperty({ pattern: IDEMPOTENCY_KEY.source })
  @Matches(IDEMPOTENCY_KEY)
  idempotencyKey!: string;
}

export class UpdateProgramDto extends ProgramTermsDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedRevision!: number;
}

export class PublishProgramDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedRevision!: number;
}

export class ChangeProgramStatusDto extends PublishProgramDto {
  @ApiProperty({ enum: ['pause', 'resume', 'close'] })
  @IsIn(['pause', 'resume', 'close'])
  action!: 'pause' | 'resume' | 'close';
}

export class ModerateProgramDto {
  @ApiProperty({ enum: ['suspend', 'reinstate'] })
  @IsIn(['suspend', 'reinstate'])
  action!: 'suspend' | 'reinstate';
}

export class CreateReferralDto {
  @ApiProperty()
  @IsString()
  @Length(1, 120)
  opportunityId!: string;

  @ApiProperty({ description: 'Digest of the published terms being accepted' })
  @Matches(/^[a-f0-9]{64}$/)
  programDigest!: string;

  @ApiProperty({
    enum: ReferralConflict,
    isArray: true,
    description: 'Every conflict that applies; [] states there are none',
  })
  @IsArray()
  @ArrayUnique()
  @IsEnum(ReferralConflict, { each: true })
  conflicts!: ReferralConflict[];

  @ApiProperty({ pattern: IDEMPOTENCY_KEY.source })
  @Matches(IDEMPOTENCY_KEY)
  idempotencyKey!: string;
}

export class InviteDto {
  @ApiProperty({ description: 'Signed invite from the referrer' })
  @IsString()
  @MaxLength(1000)
  invite!: string;
}

export class AcceptReferralDto extends InviteDto {
  @ApiProperty({ description: 'Digest of the terms the candidate reviewed' })
  @Matches(/^[a-f0-9]{64}$/)
  programDigest!: string;

  @ApiProperty({ enum: [true] })
  @Equals(true)
  consent!: boolean;

  @ApiProperty({
    description: 'Whether the employer may see who I am. Changeable later.',
  })
  @IsBoolean()
  discloseToEmployer!: boolean;

  @ApiProperty({
    enum: ReferralConflict,
    isArray: true,
    description: 'Conflicts between me and the referrer, answered separately',
  })
  @IsArray()
  @ArrayUnique()
  @IsEnum(ReferralConflict, { each: true })
  conflicts!: ReferralConflict[];
}

export class ChangeDisclosureDto {
  @ApiProperty()
  @IsBoolean()
  discloseToEmployer!: boolean;
}

export class AttributeReferralDto {
  @ApiProperty({ enum: RewardMilestone })
  @IsEnum(RewardMilestone)
  milestone!: RewardMilestone;

  @ApiProperty({ description: 'Opaque placement id; unique per employer' })
  @Matches(/^[A-Za-z0-9:_-]{1,120}$/)
  placementId!: string;
}

export class RejectReferralDto {
  @ApiProperty({
    enum: [
      ReferralReason.UNDISCLOSED_CONFLICT,
      ReferralReason.POLICY_VIOLATION,
      ReferralReason.FRAUD_CONFIRMED,
    ],
  })
  @IsIn([
    ReferralReason.UNDISCLOSED_CONFLICT,
    ReferralReason.POLICY_VIOLATION,
    ReferralReason.FRAUD_CONFIRMED,
  ])
  reason!: ReferralReason;
}

export class PageQueryDto {
  @ApiPropertyOptional({ description: 'nextCursor from the previous page' })
  @IsOptional()
  @IsMongoId()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

// ── Responses ───────────────────────────────────────────────────────────────

export class PublishedProgramDto {
  @ApiProperty() programId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty({ enum: ProgramStatus }) status!: ProgramStatus;
  @ApiProperty() version!: number;
  @ApiProperty() digest!: string;
  @ApiProperty() publishedAt!: Date;
  @ApiProperty({ type: ProgramTermsDto }) terms!: object;
}

export class ProgramAdminDto {
  @ApiProperty() programId!: string;
  @ApiProperty({ enum: ProgramStatus }) status!: ProgramStatus;
  @ApiProperty() revision!: number;
  @ApiProperty({ type: ProgramTermsDto }) draft!: object;
  @ApiProperty({ type: [PublishedProgramDto] })
  versions!: PublishedProgramDto[];
}

export class ProgramPageDto {
  @ApiProperty({ type: [PublishedProgramDto] }) items!: PublishedProgramDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class ReferralHistoryDto {
  @ApiProperty() revision!: number;
  @ApiProperty({ enum: ReferralStatus, nullable: true })
  from!: ReferralStatus | null;
  @ApiProperty({ enum: ReferralStatus }) to!: ReferralStatus;
  @ApiProperty() actorType!: string;
  @ApiProperty({ enum: ReferralReason, nullable: true })
  reason!: ReferralReason | null;
  @ApiProperty() at!: Date;
}

export class ReferralViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() programId!: string;
  @ApiProperty() programVersion!: number;
  @ApiProperty() programDigest!: string;
  @ApiProperty() opportunityId!: string;
  @ApiProperty() opportunityVersion!: number;
  @ApiProperty({ enum: ReferralStatus }) status!: ReferralStatus;
  @ApiProperty({ nullable: true, type: Date })
  attributionExpiresAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) attributedAt!: Date | null;
  @ApiPropertyOptional({ description: 'Candidate and employer views' })
  disclosedToEmployer?: boolean;
  @ApiPropertyOptional({ description: 'Employer: only while disclosed' })
  candidateId?: string;
  @ApiPropertyOptional({ description: 'Employer: only while disclosed' })
  referrerId?: string;
  @ApiPropertyOptional({ enum: ReferralConflict, isArray: true })
  disclosedConflicts?: ReferralConflict[];
  @ApiPropertyOptional({ type: [ReferralHistoryDto] })
  history?: ReferralHistoryDto[];
}

export class ReferralPageDto {
  @ApiProperty({ type: [ReferralViewDto] }) items!: ReferralViewDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class CreatedReferralDto {
  @ApiProperty({ type: ReferralViewDto }) referral!: ReferralViewDto;
  @ApiProperty({ description: 'Give this to the candidate yourself' })
  invite!: string;
  @ApiProperty() inviteExpiresAt!: Date;
}

export class InvitePreviewDto {
  @ApiProperty() referralId!: string;
  @ApiProperty() opportunityId!: string;
  @ApiProperty() inviteExpiresAt!: Date;
  @ApiProperty({ type: PublishedProgramDto }) program!: PublishedProgramDto;
}
