import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateMentorReviewDto {
  @ApiProperty({ example: 'eng-123' })
  @IsString()
  @IsNotEmpty()
  engagementId!: string;

  @ApiProperty({ example: 'mentor-123' })
  @IsString()
  @IsNotEmpty()
  mentorId!: string;

  @ApiProperty({ example: 5, minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({ example: 'Clear guidance and actionable feedback.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;

  @ApiPropertyOptional({ example: { communication: 5, expertise: 4 } })
  @IsOptional()
  @IsObject()
  dimensions?: Record<string, number>;
}
