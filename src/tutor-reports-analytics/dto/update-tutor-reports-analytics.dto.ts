import { IsString, IsOptional, IsRecord } from 'class-validator';

export class UpdateTutorReportsAnalyticsDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsRecord()
  metadata?: Record<string, unknown>;
}
