import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CharterProjectRole,
  CharterSection,
} from '../charter-amendments.types';

export class AmendmentMutationDto {
  @ApiProperty({
    description:
      'Client-generated retry key scoped to tenant, actor and action. Same key + same payload ' +
      'replays the original response; same key + different payload returns 409.',
    pattern: '^[A-Za-z0-9._-]{8,128}$',
    example: 'amendment-propose-001',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{8,128}$/)
  idempotencyKey!: string;
}

export class RegisterActiveCharterDto {
  @ApiProperty({ minLength: 1, maxLength: 128 })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  projectId!: string;

  @ApiProperty({
    description: 'Charter version currently in force (positive integer).',
    example: 3,
  })
  @IsInt()
  @Min(1)
  currentVersion!: number;

  @ApiPropertyOptional({
    description:
      'Map of user id to charter role (owner, approver, reviewer, viewer).',
    example: { 'user-1': 'owner', 'user-2': 'approver' },
  })
  @IsOptional()
  @IsObject()
  members?: Record<string, CharterProjectRole>;
}

export class CharterSectionChangeDto {
  @ApiProperty({ enum: CharterSection })
  @IsEnum(CharterSection)
  section!: CharterSection;

  @ApiProperty({ minLength: 1, maxLength: 300 })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  summary!: string;

  @ApiProperty({
    minLength: 1,
    maxLength: 20000,
    description: 'Proposed replacement content for the section (private).',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  content!: string;
}

export class ProposeCharterAmendmentDto extends AmendmentMutationDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({
    minLength: 1,
    maxLength: 2000,
    description: 'Why the amendment is needed (private; hashed in audit).',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  rationale!: string;

  @ApiProperty({
    description: 'Active charter version this amendment is based on.',
    example: 3,
  })
  @IsInt()
  @Min(1)
  baseVersion!: number;

  @ApiProperty({ type: [CharterSectionChangeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => CharterSectionChangeDto)
  changes!: CharterSectionChangeDto[];

  @ApiProperty({
    type: [String],
    description:
      'User ids whose approval is required. Each must be a charter owner/approver; ' +
      'the proposer may not be listed.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  requiredApprovers!: string[];

  @ApiProperty({
    description:
      'ISO date (YYYY-MM-DD) the amendment may take effect, today or later.',
    example: '2027-01-15',
  })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveDate!: string;
}

export class DecideCharterAmendmentDto extends AmendmentMutationDto {
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({
    description: 'Amendment revision the caller read; stale values return 409.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedRevision?: number;
}
