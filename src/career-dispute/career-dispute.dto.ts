import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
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
import {
  DisputeAction,
  DisputeCategory,
  DisputeOutcome,
  DisputeRemedy,
  DisputeSide,
  DisputeStatus,
  DisputeSubjectType,
  EvidenceVisibility,
  PartyRole,
} from './career-dispute.domain';

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
/** Opaque ids only: rejects URLs, emails and free text. */
const EVIDENCE_REF = /^[A-Za-z0-9:_-]{1,120}$/;

export class EvidenceDto {
  @ApiProperty({
    pattern: EVIDENCE_REF.source,
    description: 'Opaque id in the evidence store; never a URL or content',
  })
  @Matches(EVIDENCE_REF)
  ref!: string;

  @ApiProperty({
    enum: EvidenceVisibility,
    description:
      'moderator_only evidence is hidden from the other side, who is told it exists; decisions cannot cite it',
  })
  @IsEnum(EvidenceVisibility)
  visibility!: EvidenceVisibility;
}

export class StatementDto {
  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @Trim()
  @IsString()
  @Length(1, 5000)
  statement!: string;

  @ApiPropertyOptional({ type: [EvidenceDto], maxItems: 10 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((item: EvidenceDto) => item?.ref)
  @ValidateNested({ each: true })
  @Type(() => EvidenceDto)
  evidence?: EvidenceDto[];

  @ApiProperty()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/)
  idempotencyKey!: string;
}

export class FileDisputeDto extends StatementDto {
  @ApiProperty({ enum: DisputeSubjectType })
  @IsEnum(DisputeSubjectType)
  subjectType!: DisputeSubjectType;

  @ApiProperty()
  @IsMongoId()
  subjectId!: string;

  @ApiProperty({ enum: DisputeCategory })
  @IsEnum(DisputeCategory)
  category!: DisputeCategory;

  @ApiProperty({ enum: PartyRole, description: 'Who the claim is against' })
  @IsEnum(PartyRole)
  against!: PartyRole;

  @ApiPropertyOptional({
    description: 'File as this employer (owner/admin) instead of as myself',
  })
  @IsOptional()
  @IsMongoId()
  organizationId?: string;
}

export class FileRefereeDisputeDto extends StatementDto {
  @ApiProperty({ description: 'The signed link from the reference request' })
  @IsString()
  @MaxLength(1000)
  referenceIntent!: string;

  @ApiProperty({ enum: DisputeCategory })
  @IsEnum(DisputeCategory)
  category!: DisputeCategory;

  @ApiProperty({ enum: [PartyRole.CANDIDATE, PartyRole.EMPLOYER] })
  @IsIn([PartyRole.CANDIDATE, PartyRole.EMPLOYER])
  against!: PartyRole;
}

export class PartyIntentDto {
  @ApiProperty({ description: 'Signed dispute link returned when filing' })
  @IsString()
  @MaxLength(1000)
  partyIntent!: string;
}

export class RefereeStatementDto extends StatementDto {
  @ApiProperty()
  @IsString()
  @MaxLength(1000)
  partyIntent!: string;
}

export class DecideDisputeDto {
  @ApiProperty({ description: 'Revision the moderator reviewed' })
  @IsInt()
  @Min(1)
  expectedRevision!: number;

  @ApiProperty({ enum: DisputeOutcome })
  @IsEnum(DisputeOutcome)
  outcome!: DisputeOutcome;

  @ApiProperty({
    enum: DisputeRemedy,
    isArray: true,
    description: 'Empty when dismissed; at least one otherwise',
  })
  @IsArray()
  @ArrayUnique()
  @IsEnum(DisputeRemedy, { each: true })
  remedies!: DisputeRemedy[];

  @ApiProperty({
    minLength: 20,
    maxLength: 5000,
    description: 'Shown to both sides',
  })
  @Trim()
  @IsString()
  @Length(20, 5000)
  reasons!: string;

  @ApiProperty({
    type: [String],
    description: 'Evidence relied on; must be shared with both sides',
  })
  @IsArray()
  @ArrayMaxSize(50)
  @Matches(EVIDENCE_REF, { each: true })
  citedEvidence!: string[];
}

export class ListDisputesQueryDto {
  @ApiPropertyOptional({ description: 'List as this employer (owner/admin)' })
  @IsOptional()
  @IsMongoId()
  organizationId?: string;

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

export class ModerationQueueQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  cursor?: string;
}

// ── Responses ───────────────────────────────────────────────────────────────

export class DisputeSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: DisputeSubjectType }) subjectType!: DisputeSubjectType;
  @ApiProperty() subjectId!: string;
  @ApiProperty({ enum: DisputeCategory }) category!: DisputeCategory;
  @ApiProperty({ enum: PartyRole }) claimantRole!: PartyRole;
  @ApiProperty({ enum: PartyRole }) respondentRole!: PartyRole;
  @ApiProperty({ enum: DisputeStatus }) status!: DisputeStatus;
  @ApiProperty() revision!: number;
  @ApiProperty({ enum: DisputeSide, nullable: true })
  awaiting!: DisputeSide | null;
  @ApiProperty() responseDueAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) appealUntil!: Date | null;
  @ApiPropertyOptional({ enum: DisputeSide }) yourSide?: DisputeSide;
}

export class DisputeStatementViewDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: DisputeSide }) side!: DisputeSide;
  @ApiProperty() at!: Date;
  @ApiProperty({ type: String, nullable: true, description: 'null if erased' })
  text!: string | null;
  @ApiProperty({ type: [EvidenceDto] })
  evidence!: { ref: string | null; visibility: EvidenceVisibility }[];
  @ApiProperty({
    description: 'Evidence only moderators can see. It cannot be cited.',
  })
  withheldEvidence!: number;
}

export class DisputeDecisionViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() appeal!: boolean;
  @ApiProperty({ enum: DisputeOutcome }) outcome!: DisputeOutcome;
  @ApiProperty({ enum: DisputeRemedy, isArray: true })
  remedies!: DisputeRemedy[];
  @ApiProperty({ type: String, nullable: true }) reasons!: string | null;
  @ApiProperty() at!: Date;
}

export class DisputeHistoryViewDto {
  @ApiProperty() revision!: number;
  @ApiProperty({ enum: DisputeAction }) action!: DisputeAction;
  @ApiProperty({ enum: DisputeStatus }) status!: DisputeStatus;
  @ApiProperty() actor!: string;
  @ApiProperty() at!: Date;
}

export class RemedyResultDto {
  @ApiProperty({ enum: DisputeRemedy }) remedy!: DisputeRemedy;
  @ApiProperty({
    description: 'false when the item had already ended another way',
  })
  applied!: boolean;
}

export class DisputeViewDto extends DisputeSummaryDto {
  @ApiProperty({ type: [DisputeStatementViewDto] })
  statements!: DisputeStatementViewDto[];
  @ApiProperty({
    type: [DisputeDecisionViewDto],
    description: 'Every decision, including one replaced on appeal',
  })
  decisions!: DisputeDecisionViewDto[];
  @ApiProperty({ type: [RemedyResultDto] }) remedyResults!: RemedyResultDto[];
  @ApiProperty({ type: Date, nullable: true }) concludedAt!: Date | null;
  @ApiProperty({ type: [DisputeHistoryViewDto] })
  history!: DisputeHistoryViewDto[];
  @ApiProperty({ description: 'The stored history passes its integrity check' })
  historyIntact!: boolean;
}

export class RefereeDisputeDto {
  @ApiProperty({ type: DisputeViewDto }) dispute!: DisputeViewDto;
  @ApiProperty({ description: 'Keep this to follow and answer the dispute' })
  partyIntent!: string;
}

export class DisputePageDto {
  @ApiProperty({ type: [DisputeSummaryDto] }) items!: DisputeSummaryDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
