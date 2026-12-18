import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { MentorshipCredentialReason } from '../schemas/mentorship-credential.schema';

export class CreateMentorshipCredentialDto {
  @ApiProperty({ maxLength: 128 })
  @IsString()
  @IsNotEmpty()
  @Length(1, 128)
  subjectId!: string;

  @ApiProperty({ maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  credentialType!: string;

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ maxLength: 128 })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  externalCredentialId?: string;

  @ApiProperty({ type: String, format: 'date-time' })
  @Type(() => Date)
  @IsDate()
  issuedAt!: Date;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;
}

export class ChangeMentorshipCredentialDto {
  @ApiProperty({ enum: MentorshipCredentialReason })
  @IsEnum(MentorshipCredentialReason)
  reason!: MentorshipCredentialReason;

  @ApiPropertyOptional({
    description: 'Required only when reason is "other".',
    minLength: 10,
    maxLength: 500,
  })
  @ValidateIf(
    (dto: ChangeMentorshipCredentialDto) =>
      dto.reason === MentorshipCredentialReason.OTHER ||
      dto.reasonDetails !== undefined,
  )
  @IsString()
  @Length(10, 500)
  reasonDetails?: string;
}

export class SupersedeMentorshipCredentialDto extends CreateMentorshipCredentialDto {
  @ApiProperty({ enum: MentorshipCredentialReason })
  @IsEnum(MentorshipCredentialReason)
  reason!: MentorshipCredentialReason;

  @ApiPropertyOptional({
    description: 'Required only when reason is "other".',
    minLength: 10,
    maxLength: 500,
  })
  @ValidateIf(
    (dto: SupersedeMentorshipCredentialDto) =>
      dto.reason === MentorshipCredentialReason.OTHER ||
      dto.reasonDetails !== undefined,
  )
  @IsString()
  @Length(10, 500)
  reasonDetails?: string;
}
