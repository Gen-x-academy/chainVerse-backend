import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MinLength } from 'class-validator';

export class CreateStudentDto {
  @ApiProperty({
    example: 'Jane',
    description: "Student's first name",
  })
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiProperty({
    example: 'Doe',
    description: "Student's last name",
  })
  @IsString()
  @IsNotEmpty()
  lastName: string;

  @ApiProperty({
    example: 'jane.doe@example.com',
    format: 'email',
    description: 'Login email; a verification link is sent here',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'SecurePass1!',
    format: 'password',
    minLength: 8,
    description: 'At least 8 characters',
  })
  @IsString()
  @MinLength(8)
  password: string;
}
