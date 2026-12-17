import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Min } from 'class-validator';

export class UpdateStudentCartDto {
  @ApiPropertyOptional({ example: 1, minimum: 1, description: 'Quantity for the cart item' })
  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;
}
