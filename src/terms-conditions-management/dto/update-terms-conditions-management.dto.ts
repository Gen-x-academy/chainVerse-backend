import { PartialType } from '@nestjs/swagger';
import { CreateTermsConditionsManagementDto } from './create-terms-conditions-management.dto';

export class UpdateTermsConditionsManagementDto extends PartialType(
  CreateTermsConditionsManagementDto,
) {}
