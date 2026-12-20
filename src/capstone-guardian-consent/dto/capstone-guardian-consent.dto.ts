import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  CapstoneConsentScope,
  ConsentRevocationReason,
  GuardianConsentBasis,
  GuardianRelationshipKind,
  RelationshipVerificationStatus,
} from '../capstone-guardian-consent.types';

export class GuardianMutationDto {
  @ApiProperty({
    description:
      'Client-generated retry key scoped to tenant, actor and action. Same key + same payload ' +
      'replays the original response; same key + different payload returns 409.',
    pattern: '^[A-Za-z0-9._-]{8,128}$',
    example: 'guardian-grant-2026-01',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{8,128}$/)
  idempotencyKey!: string;
}

const idProperty = { minLength: 1, maxLength: 128 } as const;

export class RecordRequirementDto extends GuardianMutationDto {
  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  projectId!: string;

  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  participantId!: string;

  @ApiProperty({ enum: GuardianConsentBasis })
  @IsEnum(GuardianConsentBasis)
  basis!: GuardianConsentBasis;

  @ApiProperty({ enum: CapstoneConsentScope, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsEnum(CapstoneConsentScope, { each: true })
  requiredScopes!: CapstoneConsentScope[];

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  materialVersion!: number;

  @ApiProperty({
    description:
      'SHA-256 (hex) of the material terms presented to the guardian. The terms text is never stored here.',
    pattern: '^[a-f0-9]{64}$',
  })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  materialHash!: string;
}

export class MaterialChangeDto extends GuardianMutationDto {
  @ApiProperty({
    description:
      'Requirement version the caller read; stale writes are rejected.',
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty({ minimum: 2 })
  @IsInt()
  @Min(2)
  materialVersion!: number;

  @ApiProperty({ pattern: '^[a-f0-9]{64}$' })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  materialHash!: string;

  @ApiPropertyOptional({ enum: CapstoneConsentScope, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsEnum(CapstoneConsentScope, { each: true })
  requiredScopes?: CapstoneConsentScope[];
}

export class RecordRelationshipDto extends GuardianMutationDto {
  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  participantId!: string;

  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  guardianId!: string;

  @ApiProperty({ enum: GuardianRelationshipKind })
  @IsEnum(GuardianRelationshipKind)
  relationship!: GuardianRelationshipKind;

  @ApiProperty({
    description:
      'Opaque reference from the relationship-verification provider. Never send identity documents, contact details or identity numbers.',
    pattern: '^[A-Za-z0-9._:-]{4,128}$',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{4,128}$/)
  verifiedRelationshipRef!: string;

  @ApiProperty({ enum: RelationshipVerificationStatus })
  @IsEnum(RelationshipVerificationStatus)
  verificationStatus!: RelationshipVerificationStatus;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  verificationExpiresAt?: string;
}

export class GrantConsentDto extends GuardianMutationDto {
  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  projectId!: string;

  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  participantId!: string;

  @ApiProperty(idProperty)
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  relationshipId!: string;

  @ApiProperty({ enum: CapstoneConsentScope, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsEnum(CapstoneConsentScope, { each: true })
  scopes!: CapstoneConsentScope[];

  @ApiProperty({
    description: 'Material terms version being consented to; must be current.',
    minimum: 1,
  })
  @IsInt()
  @Min(1)
  materialVersion!: number;

  @ApiProperty({ pattern: '^[a-f0-9]{64}$' })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  materialHash!: string;

  @ApiProperty({
    format: 'date-time',
    description: 'Consent expiry; at most 366 days ahead.',
  })
  @IsISO8601()
  expiresAt!: string;
}

export class RevokeConsentDto extends GuardianMutationDto {
  @ApiProperty({ enum: ConsentRevocationReason })
  @IsEnum(ConsentRevocationReason)
  reason!: ConsentRevocationReason;

  @ApiPropertyOptional({
    description: 'Consent version the caller read; stale writes are rejected.',
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
