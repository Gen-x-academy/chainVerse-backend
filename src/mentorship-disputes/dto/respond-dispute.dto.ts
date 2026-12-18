import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RespondDisputeDto {
  @ApiProperty({ example: 'The session was delivered and evidence is attached.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  response!: string;
}
