import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsMongoId, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { EmployerProfileStatus, VerificationBadgeStatus, VerificationBadgeType } from '../schemas/employer-profile.schema';

export class EmployerLocationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) mode?: string;
}

export class UpsertEmployerBadgeDto {
  @ApiProperty({ enum: VerificationBadgeType }) @IsEnum(VerificationBadgeType) type!: VerificationBadgeType;
  @ApiProperty({ enum: VerificationBadgeStatus }) @IsEnum(VerificationBadgeStatus) status!: VerificationBadgeStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) issuer?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) evidenceRef?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() expiresAt?: string;
}

export class CreateEmployerProfileDto {
  @ApiProperty() @IsMongoId() organizationId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) mission?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) industry?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) sizeBand?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(20) workModes?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(50) benefits?: string[];
  @ApiPropertyOptional({ type: [EmployerLocationDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => EmployerLocationDto) locations?: EmployerLocationDto[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(100) activeOpportunityIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsEmail() @MaxLength(120) contactEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl() @MaxLength(200) website?: string;
}

export class UpdateEmployerProfileDto extends PartialType(CreateEmployerProfileDto) {}

export class ChangeEmployerStatusDto {
  @ApiProperty({ enum: EmployerProfileStatus }) @IsEnum(EmployerProfileStatus) status!: EmployerProfileStatus;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() suspendedUntil?: string;
}

export class EmployerPolicySectionDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) key!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) title!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(10000) body!: string;
}

export class UpsertEmployerPolicyDto {
  @ApiProperty({ type: [EmployerPolicySectionDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => EmployerPolicySectionDto) sections!: EmployerPolicySectionDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) changeSummary?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() effectiveAt?: string;
}

export class ListEmployerPublicQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) industry?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) workMode?: string;
}
