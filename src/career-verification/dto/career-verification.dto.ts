import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { VerificationStatus, VerificationSubjectType } from '../schemas/career-verification.schema';
import { VisibilityAudience } from '../schemas/career-visibility.schema';

export class SubmitVerificationDto {
  @ApiProperty({ enum: VerificationSubjectType }) @IsEnum(VerificationSubjectType) subjectType!: VerificationSubjectType;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) subjectId!: string; // userId or orgId
  @ApiPropertyOptional() @IsOptional() @IsMongoId() tenantId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) providerRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) policyCode?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(20) evidenceRefs?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() consentRecorded?: boolean;
}

export class ReviewVerificationDto {
  @ApiProperty({ enum: VerificationStatus }) @IsEnum(VerificationStatus) status!: VerificationStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
}

export class UpsertVisibilityDto {
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) experience?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) education?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) skills?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) portfolio?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) availability?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) location?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) contact?: VisibilityAudience;
  @ApiPropertyOptional({ enum: VisibilityAudience }) @IsOptional() @IsEnum(VisibilityAudience) opportunitySeekingStatus?: VisibilityAudience;
}

export class ReadinessInputDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasHeadline?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasBio?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasSkills?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasExperience?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasEducation?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasPortfolio?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasAvailability?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() identityVerified?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() hasOpportunitySeekingStatus?: boolean;
}
