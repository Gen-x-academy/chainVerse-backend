import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { SafeguardingCategory, SafeguardingSeverity } from '../schemas/safeguarding-case.schema';

export class ReportConcernDto {
  @ApiProperty({ example: 'user-123' })
  @IsString()
  @IsNotEmpty()
  subjectId!: string;

  @ApiProperty({ enum: SafeguardingCategory })
  @IsEnum(SafeguardingCategory)
  category!: SafeguardingCategory;

  @ApiPropertyOptional({ enum: SafeguardingSeverity })
  @IsOptional()
  @IsEnum(SafeguardingSeverity)
  severity?: SafeguardingSeverity;

  @ApiProperty({ example: 'Inappropriate messages were sent during a session.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;

  @ApiPropertyOptional({ type: [String], example: ['evidence-ref-1'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceReferences?: string[];

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  urgent?: boolean;
}
