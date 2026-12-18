import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DisputeCategory } from '../schemas/mentorship-dispute.schema';

class EvidenceDto {
  @ApiProperty({ example: 'message' })
  @IsString()
  @IsNotEmpty()
  kind!: string;

  @ApiProperty({ example: 'msg_123' })
  @IsString()
  @IsNotEmpty()
  reference!: string;

  @ApiPropertyOptional({ example: 'Screenshot of agreement' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class OpenDisputeDto {
  @ApiProperty({ example: 'engagement-123' })
  @IsString()
  @IsNotEmpty()
  engagementId!: string;

  @ApiProperty({ example: 'mentor-456' })
  @IsString()
  @IsNotEmpty()
  respondentId!: string;

  @ApiProperty({ enum: DisputeCategory })
  @IsEnum(DisputeCategory)
  category!: DisputeCategory;

  @ApiProperty({ example: 'Session was not delivered as agreed.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  claim!: string;

  @ApiProperty({ example: 100, minimum: 0 })
  @IsNumber()
  @Min(0)
  heldAmount!: number;

  @ApiPropertyOptional({ type: [EvidenceDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EvidenceDto)
  evidence?: EvidenceDto[];

  @ApiProperty({ example: 'idem-key-001' })
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}
