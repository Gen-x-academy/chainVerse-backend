import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AttestationAssessment,
  AttestationReasonCode,
  AttestationRelationship,
  AttestationReuse,
  AttestationStatus,
  MAX_SHARED_EMPLOYERS,
  MAX_VALID_DAYS,
  MIN_VALID_DAYS,
} from './career-attestation.domain';

export class AttestationClaimDto {
  @ApiProperty({ description: 'One of the claims the candidate requested.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  claim!: string;

  @ApiProperty({ enum: AttestationAssessment })
  @IsEnum(AttestationAssessment)
  assessment!: AttestationAssessment;

  @ApiPropertyOptional({
    description:
      'Private job-related narrative. Encrypted at rest; only a keyed digest is bound into the attestation.',
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  statement?: string;
}

export class PrepareAttestationDto {
  @ApiProperty({
    writeOnly: true,
    description: 'The signed CAREER-132 referee intent, already accepted.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  intent!: string;

  @ApiProperty({ enum: AttestationRelationship })
  @IsEnum(AttestationRelationship)
  relationship!: AttestationRelationship;

  @ApiProperty({ example: 2023 })
  @IsInt()
  @Min(1950)
  @Max(2200)
  relationshipStartYear!: number;

  @ApiPropertyOptional({
    description: 'Omit when the relationship is ongoing.',
  })
  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2200)
  relationshipEndYear?: number;

  @ApiProperty({ description: 'Must be true.' })
  @Equals(true)
  relationshipConfirmed!: boolean;

  @ApiProperty({ type: [AttestationClaimDto], minItems: 1, maxItems: 10 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AttestationClaimDto)
  claims!: AttestationClaimDto[];

  @ApiProperty({ enum: AttestationReuse })
  @IsEnum(AttestationReuse)
  reuse!: AttestationReuse;

  @ApiPropertyOptional({ default: 1, maximum: MAX_SHARED_EMPLOYERS })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SHARED_EMPLOYERS)
  maxEmployers?: number;

  @ApiProperty({ minimum: MIN_VALID_DAYS, maximum: MAX_VALID_DAYS })
  @IsInt()
  @Min(MIN_VALID_DAYS)
  @Max(MAX_VALID_DAYS)
  validForDays!: number;

  @ApiPropertyOptional({
    default: false,
    description: 'Whether the candidate may read the private statements.',
  })
  @IsOptional()
  @IsBoolean()
  candidateMayReadStatements?: boolean;
}

export class SignAttestationDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  signingIntent!: string;

  @ApiProperty({ description: 'Digest of the version the referee reviewed.' })
  @Matches(/^[a-f0-9]{64}$/)
  digest!: string;

  @ApiProperty({
    description:
      'Must be true: consent to disclose this exact version under its reuse and expiry policy.',
  })
  @Equals(true)
  consent!: boolean;
}

export class RevokeByRefereeDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  managementIntent!: string;

  @ApiProperty({
    enum: [
      AttestationReasonCode.REFEREE_WITHDREW,
      AttestationReasonCode.REFEREE_CORRECTION,
      AttestationReasonCode.NOT_THE_REFEREE,
    ],
  })
  @IsIn([
    AttestationReasonCode.REFEREE_WITHDREW,
    AttestationReasonCode.REFEREE_CORRECTION,
    AttestationReasonCode.NOT_THE_REFEREE,
  ])
  reasonCode!: AttestationReasonCode;
}

export class ShareAttestationDto {
  @ApiProperty()
  @IsMongoId()
  organizationId!: string;
}

export class ModerateAttestationDto {
  @ApiProperty({ enum: ['suspend', 'restore', 'revoke'] })
  @IsIn(['suspend', 'restore', 'revoke'])
  action!: 'suspend' | 'restore' | 'revoke';

  @ApiProperty({
    enum: [
      AttestationReasonCode.MODERATION_REVIEW,
      AttestationReasonCode.MODERATION_CLEARED,
      AttestationReasonCode.POLICY_VIOLATION,
      AttestationReasonCode.FRAUD_CONFIRMED,
    ],
  })
  @IsIn([
    AttestationReasonCode.MODERATION_REVIEW,
    AttestationReasonCode.MODERATION_CLEARED,
    AttestationReasonCode.POLICY_VIOLATION,
    AttestationReasonCode.FRAUD_CONFIRMED,
  ])
  reasonCode!: AttestationReasonCode;
}

export class VerifyAttestationDto {
  @ApiProperty()
  @IsMongoId()
  attestationId!: string;

  @ApiProperty()
  @Matches(/^[a-f0-9]{64}$/)
  digest!: string;
}

export class AttestationClaimViewDto {
  @ApiProperty() claim!: string;
  @ApiProperty({ enum: AttestationAssessment })
  assessment!: AttestationAssessment;
  @ApiProperty() hasStatement!: boolean;
  @ApiPropertyOptional({
    description: 'Only for readers the referee permitted.',
  })
  statement?: string;
}

export class AttestationHistoryViewDto {
  @ApiProperty() revision!: number;
  @ApiProperty({ type: String, nullable: true })
  from!: AttestationStatus | null;
  @ApiProperty({ enum: AttestationStatus }) to!: AttestationStatus;
  @ApiProperty() actorType!: string;
  @ApiProperty({ type: String, nullable: true })
  reasonCode!: AttestationReasonCode | null;
  @ApiProperty() at!: Date;
}

export class AttestationViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() referenceId!: string;
  @ApiProperty({ enum: AttestationStatus }) status!: AttestationStatus;
  @ApiProperty() version!: number;
  @ApiProperty() digest!: string;
  @ApiProperty() issuerRef!: string;
  @ApiProperty() subjectRef!: string;
  @ApiPropertyOptional({ description: 'Authorized readers only.' })
  candidateId?: string;
  @ApiProperty() purposeType!: string;
  @ApiProperty({ type: String, nullable: true })
  opportunityId!: string | null;
  @ApiProperty({ enum: AttestationRelationship })
  relationship!: AttestationRelationship;
  @ApiProperty() relationshipStartYear!: number;
  @ApiProperty({ type: Number, nullable: true })
  relationshipEndYear!: number | null;
  @ApiProperty({ type: [AttestationClaimViewDto] })
  claims!: AttestationClaimViewDto[];
  @ApiProperty({ enum: AttestationReuse }) reuse!: AttestationReuse;
  @ApiProperty() maxEmployers!: number;
  @ApiProperty({ type: Date, nullable: true }) issuedAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) expiresAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) revokedAt!: Date | null;
  @ApiPropertyOptional({ type: [String], description: 'Candidate only.' })
  sharedWith?: string[];
  @ApiPropertyOptional({ type: [AttestationHistoryViewDto] })
  history?: AttestationHistoryViewDto[];
}

export class PreparedAttestationDto {
  @ApiProperty() attestationId!: string;
  @ApiProperty() version!: number;
  @ApiProperty() digest!: string;
  @ApiProperty({ description: 'Bound to this version only; expires in 1h.' })
  signingIntent!: string;
  @ApiProperty({ type: AttestationViewDto }) preview!: AttestationViewDto;
}

export class SignedAttestationDto {
  @ApiProperty() attestationId!: string;
  @ApiProperty({ enum: AttestationStatus }) status!: AttestationStatus;
  @ApiProperty() version!: number;
  @ApiProperty() digest!: string;
  @ApiProperty() issuedAt!: Date;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty({ description: 'Lets the referee revoke until expiry.' })
  managementIntent!: string;
}

export class AttestationStatusDto {
  @ApiProperty() attestationId!: string;
  @ApiProperty({ enum: AttestationStatus }) status!: AttestationStatus;
}

export class AttestationVerificationDto {
  @ApiProperty() valid!: boolean;
  @ApiProperty({ enum: AttestationStatus }) status!: AttestationStatus;
  @ApiProperty() version!: number;
  @ApiProperty() issuedAt!: Date;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) revokedAt!: Date | null;
}
