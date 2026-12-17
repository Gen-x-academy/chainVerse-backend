import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

export class LoginStudentDto {
  @ApiProperty({
    example: 'jane.doe@example.com',
    format: 'email',
    description: 'Email used at registration (must be verified)',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'SecurePass1!',
    format: 'password',
    description: 'Account password',
  })
  @IsString()
  @IsNotEmpty()
  password: string;
}
