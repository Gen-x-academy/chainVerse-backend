import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsEmail, IsEnum, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { CareerRoleType } from '../schemas/career-workspace.schema';

export class CreateWorkspaceDto {
  @ApiProperty() @IsMongoId() organizationId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
}

export class UpdateOnboardingStepDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) stepKey!: string;
  @ApiProperty() @IsNotEmpty() done!: boolean;
}

export class SwitchRoleDto {
  @ApiProperty({ enum: CareerRoleType }) @IsEnum(CareerRoleType) role!: CareerRoleType;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() organizationId?: string;
}

export class CreateInviteDto {
  @ApiProperty() @IsEmail() email!: string;
  @ApiProperty({ enum: CareerRoleType }) @IsEnum(CareerRoleType) role!: CareerRoleType;
}

export class AcceptInviteDto {
  @ApiProperty() @IsString() @IsNotEmpty() token!: string;
}

export class ExportProfileDto {
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsString({ each: true }) @ArrayMaxSize(20) sections?: string[];
}
