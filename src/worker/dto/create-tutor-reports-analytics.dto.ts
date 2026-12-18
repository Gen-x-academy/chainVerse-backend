import { IsString, IsOptional, IsRecord } from 'class-validator';

export class CreateTutorReportsAnalyticsDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsRecord()
  metadata?: Record<string, unknown>;
}
