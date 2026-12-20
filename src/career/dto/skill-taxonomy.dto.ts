import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SkillStatus } from '../schemas/skill-taxonomy.schema';

export class SkillProficiencyLevelDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(60) key!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) label!: string;
  @ApiProperty() @IsInt() @Min(0) @Max(10) rank!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
}

export class CreateSkillTaxonomyDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiProperty({ description: 'Stable URL/search slug; lowercase kebab-case recommended' })
  @IsString() @IsNotEmpty() @MaxLength(140) slug!: string;
  @ApiProperty({ description: 'Stable external/search identifier; immutable after create' })
  @IsString() @IsNotEmpty() @MaxLength(64) stableId!: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() parentSkillId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(50) aliases?: string[];
  @ApiPropertyOptional({ type: [SkillProficiencyLevelDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => SkillProficiencyLevelDto) proficiencyLevels?: SkillProficiencyLevelDto[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(50) evidenceRequirements?: string[];
}

export class UpdateSkillTaxonomyDto extends PartialType(CreateSkillTaxonomyDto) {
  // stableId is immutable; enforced in service.
}

export class DeprecateSkillDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() replacedBySkillId?: string;
}

export class ListSkillsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) q?: string;
  @ApiPropertyOptional({ enum: SkillStatus }) @IsOptional() @IsEnum(SkillStatus) status?: SkillStatus;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() parentSkillId?: string;
}
