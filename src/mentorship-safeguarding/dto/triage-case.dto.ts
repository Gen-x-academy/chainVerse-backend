import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { SafeguardingCaseStatus } from '../schemas/safeguarding-case.schema';

export class TriageCaseDto {
  @ApiProperty({ example: 'moderator-1' })
  @IsString()
  @IsNotEmpty()
  assigneeId!: string;

  @ApiPropertyOptional({ enum: SafeguardingCaseStatus })
  @IsOptional()
  @IsEnum(SafeguardingCaseStatus)
  status?: SafeguardingCaseStatus;

  @ApiPropertyOptional({ example: 'High-risk category; escalated for immediate review.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  triageNotes?: string;
}
