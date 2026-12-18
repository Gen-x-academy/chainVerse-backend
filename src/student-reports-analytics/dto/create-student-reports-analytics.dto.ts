import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateStudentReportsAnalyticsDto {
  @ApiProperty({ example: 'Weekly engagement report', description: 'Report title' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ example: 'Summary of student activity for the week' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    example: { cohort: '2026-Q2' },
    description: 'Arbitrary report metadata',
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
