import { PartialType } from '@nestjs/swagger';
import { IsString, IsOptional, IsRecord } from 'class-validator';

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

export class UpdateTutorJwtAuthDto extends PartialType(CreateTutorJwtAuthDto) {}
