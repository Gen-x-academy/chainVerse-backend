import { IsString, IsOptional } from 'class-validator';

export class CreateTutorJwtAuthDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsRecord()
  metadata?: Record<string, unknown>;
}
