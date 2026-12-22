import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  ProfessionalReferenceChannel,
  ProfessionalReferencePurposeType,
  ProfessionalReferenceStatus,
} from '../schemas/professional-reference.schema';

export class CreateProfessionalReferenceDto {
  @ApiProperty({ enum: ProfessionalReferencePurposeType })
  @IsEnum(ProfessionalReferencePurposeType)
  purposeType!: ProfessionalReferencePurposeType;

  @ApiProperty({
    description:
      'Exact disclosure shown to the referee; do not include private identity evidence.',
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  disclosurePurpose!: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: 10 })
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(120, { each: true })
  requestedClaims!: string[];

  @ApiProperty({ enum: ProfessionalReferenceChannel })
  @IsEnum(ProfessionalReferenceChannel)
  channel!: ProfessionalReferenceChannel;

  @ApiProperty({
    description: 'Email or E.164 phone number for the referee, encrypted at rest.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  contact!: string;

  @ApiPropertyOptional({ description: 'Required for opportunity-specific requests' })
  @IsOptional()
  @IsMongoId()
  employerOrganizationId?: string;

  @ApiPropertyOptional({ description: 'Required for opportunity-specific requests' })
  @IsOptional()
  @IsMongoId()
  opportunityId?: string;

  @ApiPropertyOptional({
    description: 'Defaults to 14 days from creation; maximum 30 days.',
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiProperty({
    description:
      'Must be true to record explicit candidate consent to disclose the listed purpose and claims.',
  })
  @IsBoolean()
  consent!: boolean;
}

export class RespondToProfessionalReferenceIntentDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  intent!: string;

  @ApiProperty({ enum: [ProfessionalReferenceStatus.ACCEPTED, ProfessionalReferenceStatus.DECLINED] })
  @IsIn([ProfessionalReferenceStatus.ACCEPTED, ProfessionalReferenceStatus.DECLINED])
  decision!: ProfessionalReferenceStatus.ACCEPTED | ProfessionalReferenceStatus.DECLINED;
}

export class InspectProfessionalReferenceIntentDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  intent!: string;
}

export class ReferenceContactValidation {
  static isValid(
    channel: ProfessionalReferenceChannel,
    contact: string,
  ): boolean {
    if (channel === ProfessionalReferenceChannel.EMAIL) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
    }
    return /^\+[1-9]\d{7,14}$/.test(contact);
  }
}

export class ProfessionalReferenceViewDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ProfessionalReferenceStatus }) status!: ProfessionalReferenceStatus;
  @ApiProperty({ enum: ProfessionalReferencePurposeType }) purposeType!: ProfessionalReferencePurposeType;
  @ApiProperty() disclosurePurpose!: string;
  @ApiProperty({ type: [String] }) requestedClaims!: string[];
  @ApiProperty({ nullable: true }) employerOrganizationId!: string | null;
  @ApiProperty({ nullable: true }) opportunityId!: string | null;
  @ApiProperty({ enum: ProfessionalReferenceChannel }) channel!: ProfessionalReferenceChannel;
  @ApiProperty() expiresAt!: Date;
  @ApiProperty() candidateConsentAt!: Date;
  @ApiProperty({ nullable: true }) respondedAt!: Date | null;
  @ApiProperty({ nullable: true }) initialDeliveryAt!: Date | null;
  @ApiProperty() remindersSent!: number;
}

export class ProfessionalReferenceDisclosureDto {
  @ApiProperty({ enum: ProfessionalReferencePurposeType }) purposeType!: ProfessionalReferencePurposeType;
  @ApiProperty() disclosurePurpose!: string;
  @ApiProperty({ type: [String] }) requestedClaims!: string[];
  @ApiProperty() expiresAt!: Date;
}

export class ProfessionalReferenceDecisionResultDto {
  @ApiProperty({
    enum: [ProfessionalReferenceStatus.ACCEPTED, ProfessionalReferenceStatus.DECLINED],
  })
  status!: ProfessionalReferenceStatus.ACCEPTED | ProfessionalReferenceStatus.DECLINED;
}
