import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RevokeCredentialDto {
  @ApiProperty({ example: 'Engagement was invalidated after review.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ example: 'moderator-1' })
  @IsString()
  @IsNotEmpty()
  revokedBy!: string;
}
