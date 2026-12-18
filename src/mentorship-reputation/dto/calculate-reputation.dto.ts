import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class CalculateReputationDto {
  @ApiProperty({ example: 'mentor-123' })
  @IsString()
  @IsNotEmpty()
  mentorId!: string;

  @ApiProperty({ example: 12, minimum: 0 })
  @IsInt()
  @Min(0)
  eligibleReviewCount!: number;

  @ApiProperty({ example: 10, minimum: 0 })
  @IsInt()
  @Min(0)
  completedEngagementCount!: number;

  @ApiProperty({ example: 4.6, minimum: 0, maximum: 5 })
  @IsNumber()
  @Min(0)
  @Max(5)
  averageReviewScore!: number;

  @ApiProperty({ example: 0.95, minimum: 0, maximum: 1 })
  @IsNumber()
  @Min(0)
  @Max(1)
  reliabilityRate!: number;

  @ApiPropertyOptional({ example: 1, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  substantiatedPolicyOutcomes?: number;

  @ApiPropertyOptional({ example: ['race', 'gender'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  excludedProtectedAttributes?: string[];
}
