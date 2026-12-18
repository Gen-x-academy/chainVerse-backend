import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ApplyProtectiveMeasureDto {
  @ApiProperty({ type: [String], example: ['restrict_messaging', 'restrict_booking'] })
  @IsArray()
  @IsString({ each: true })
  measures!: string[];

  @ApiProperty({ example: 'Protect participants while the case is assessed.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional({ example: '2026-12-31T00:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
