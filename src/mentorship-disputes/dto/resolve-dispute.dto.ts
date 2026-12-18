import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { DisputeRemedy } from '../schemas/mentorship-dispute.schema';

export class ResolveDisputeDto {
  @ApiProperty({ enum: DisputeRemedy })
  @IsEnum(DisputeRemedy)
  remedy!: DisputeRemedy;

  @ApiPropertyOptional({ example: 50, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  remedyAmount?: number;

  @ApiProperty({ example: 'Partial refund approved based on evidence.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  resolutionReason!: string;

  @ApiProperty({ example: 'moderator-1' })
  @IsString()
  @IsNotEmpty()
  resolvedBy!: string;
}
