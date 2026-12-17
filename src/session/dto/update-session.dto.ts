import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateSessionDto {
  @ApiPropertyOptional({ example: true, description: 'Whether the session is active' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
