import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class IssueCredentialDto {
  @ApiProperty({ example: 'mentor-123' })
  @IsString()
  @IsNotEmpty()
  mentorId!: string;

  @ApiProperty({ example: 'mentee-456' })
  @IsString()
  @IsNotEmpty()
  menteeId!: string;

  @ApiProperty({ example: 'engagement-789' })
  @IsString()
  @IsNotEmpty()
  engagementId!: string;

  @ApiProperty({ example: 'Mentorship Completion' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  program!: string;

  @ApiProperty({ example: 'Completed all required sessions and milestones.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  outcome!: string;

  /**
   * Caller must evaluate eligibility at issuance time. The service refuses issuance when false.
   */
  @ApiProperty({ example: true })
  @IsBoolean()
  completionRequirementsMet!: boolean;
}
