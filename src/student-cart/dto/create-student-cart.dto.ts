import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId, IsNotEmpty } from 'class-validator';

export class CreateStudentCartDto {
  @ApiProperty({ example: '507f1f77bcf86cd799439011', description: 'Course ID to add to cart' })
  @IsMongoId()
  @IsNotEmpty()
  courseId!: string;
}
