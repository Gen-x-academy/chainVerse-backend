import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  CareerProfileStatus,
  CareerProfileType,
  OpportunitySeekingStatus,
  WorkMode,
} from '../schemas/career-profile.schema';

export class CareerSkillRefDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  skillId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  proficiency?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(20)
  evidenceRefs?: string[];
}

export class CareerExperienceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  organization!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;
}

export class CareerEducationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  institution!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  credential?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  fieldOfStudy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  completedAt?: string;
}

export class CareerLocationPolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  willingToRelocate?: boolean;

  @ApiPropertyOptional({ enum: WorkMode, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(WorkMode, { each: true })
  workModes?: WorkMode[];
}

export class CareerPrivacyControlsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showEmail?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showLocation?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showExperience?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showEducation?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showSkills?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showPortfolio?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() showAvailability?: boolean;
}

export class CreateCareerProfileDto {
  @ApiProperty({ enum: CareerProfileType })
  @IsEnum(CareerProfileType)
  profileType!: CareerProfileType;

  @ApiPropertyOptional({ description: 'Required for recruiter profiles; must be an org the actor belongs to' })
  @IsOptional()
  @IsMongoId()
  organizationId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) headline?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) bio?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(30) goals?: string[];
  @ApiPropertyOptional({ type: [CareerSkillRefDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CareerSkillRefDto) skills?: CareerSkillRefDto[];
  @ApiPropertyOptional({ type: [CareerExperienceDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CareerExperienceDto) experience?: CareerExperienceDto[];
  @ApiPropertyOptional({ type: [CareerEducationDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => CareerEducationDto) education?: CareerEducationDto[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(30) languages?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsUrl({}, { each: true }) @ArrayMaxSize(20) portfolioLinks?: string[];
  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => CareerLocationPolicyDto) locationPolicy?: CareerLocationPolicyDto;
  @ApiPropertyOptional({ enum: OpportunitySeekingStatus }) @IsOptional() @IsEnum(OpportunitySeekingStatus) opportunitySeekingStatus?: OpportunitySeekingStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) availability?: string;
  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => CareerPrivacyControlsDto) privacyControls?: CareerPrivacyControlsDto;

  // Alumni
  @ApiPropertyOptional() @IsOptional() @IsDateString() graduationDate?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(50) verifiedAchievements?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() mentoringAvailable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) employerAffiliation?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() alumniDirectoryVisible?: boolean;

  // Recruiter
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(160) recruiterRoleTitle?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(30) hiringScopes?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) contactPolicy?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsMongoId({ each: true }) @ArrayMaxSize(50) delegatedToUserIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsDateString() tenureStartedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() tenureEndedAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() publicRecruiterProfile?: boolean;
}

export class UpdateCareerProfileDto extends PartialType(CreateCareerProfileDto) {
  // profileType/organizationId are immutable via update; enforce in service.
}

export class ChangeCareerProfileStatusDto {
  @ApiProperty({ enum: CareerProfileStatus })
  @IsEnum(CareerProfileStatus)
  status!: CareerProfileStatus;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ListCareerProfilesQueryDto {
  @ApiPropertyOptional({ enum: CareerProfileType })
  @IsOptional()
  @IsEnum(CareerProfileType)
  profileType?: CareerProfileType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  organizationId?: string;

  @ApiPropertyOptional({ enum: CareerProfileStatus })
  @IsOptional()
  @IsEnum(CareerProfileStatus)
  status?: CareerProfileStatus;
}
