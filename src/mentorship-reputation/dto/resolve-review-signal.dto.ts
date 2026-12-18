import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ReviewSignalStatus } from '../schemas/mentor-review-signal.schema';

export class ResolveReviewSignalDto {
  @ApiProperty({ enum: [ReviewSignalStatus.CLEARED, ReviewSignalStatus.CONFIRMED] })
  @IsEnum(ReviewSignalStatus)
  status!: ReviewSignalStatus.CLEARED | ReviewSignalStatus.CONFIRMED;

  @ApiPropertyOptional({ example: 'Manual review found no policy violation.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  policyAction?: string;

  @ApiProperty({ example: 'moderator-1' })
  @IsString()
  @IsNotEmpty()
  resolvedBy!: string;
}
