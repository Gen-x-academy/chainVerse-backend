import { ApiProperty } from '@nestjs/swagger';
import { IsJWT, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RefreshTokenDto {
  @ApiProperty({
    description:
      'The refresh token issued at login or by the previous refresh.',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    maxLength: 4096,
  })
  @IsString({ message: 'refreshToken must be a string' })
  @IsNotEmpty({ message: 'refreshToken should not be empty' })
  @MaxLength(4096, { message: 'refreshToken is too long' })
  @IsJWT({ message: 'refreshToken must be a valid token' })
  refreshToken: string;
}
