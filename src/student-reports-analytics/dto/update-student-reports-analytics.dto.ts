import { PartialType } from '@nestjs/swagger';
import { CreateStudentReportsAnalyticsDto } from './create-student-reports-analytics.dto';

export class UpdateStudentReportsAnalyticsDto extends PartialType(
  CreateStudentReportsAnalyticsDto,
) {}
