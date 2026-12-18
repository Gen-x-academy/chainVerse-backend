import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { ReviewSignalType } from '../schemas/mentor-review-signal.schema';

export class CreateReviewSignalDto {
  @ApiProperty({ example: 'mentor-123' })
  @IsString()
  @IsNotEmpty()
  mentorId!: string;

  @ApiProperty({ example: 'review-456' })
  @IsString()
  @IsNotEmpty()
  reviewId!: string;

  @ApiProperty({ enum: ReviewSignalType })
  @IsEnum(ReviewSignalType)
  signalType!: ReviewSignalType;

  @ApiProperty({ example: 'Multiple reviews submitted from related accounts in a short window.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  explanation!: string;

  @ApiPropertyOptional({ example: 72, minimum: 0, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  confidenceScore?: number;
}
