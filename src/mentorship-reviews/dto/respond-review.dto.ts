import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RespondReviewDto {
  @ApiProperty({ example: 'Thank you for the feedback. I appreciate the opportunity to mentor you.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body!: string;
}
