import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { SafetyRecordCategory } from '../schemas/safety-legal-hold.schema';

export class ApplyLegalHoldDto {
  @ApiProperty({ enum: SafetyRecordCategory })
  @IsEnum(SafetyRecordCategory)
  category!: SafetyRecordCategory;

  @ApiProperty({ example: 'record-123' })
  @IsString()
  @IsNotEmpty()
  recordId!: string;

  @ApiProperty({ example: 'Active investigation requires preservation.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}
