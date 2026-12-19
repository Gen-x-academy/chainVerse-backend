import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../common/audit/audit.module';
import { OrganizationMember, OrganizationMemberSchema } from '../organization-member/schemas/organization-member.schema';
import { CareerVerification, CareerVerificationSchema } from './schemas/career-verification.schema';
import { CareerVisibility, CareerVisibilitySchema } from './schemas/career-visibility.schema';
import { CareerVerificationService } from './services/career-verification.service';
import { CareerVisibilityService } from './services/career-visibility.service';
import { CareerReadinessService } from './services/career-readiness.service';
import { CareerVerificationController } from './controllers/career-verification.controller';
import { CareerVisibilityReadinessController } from './controllers/career-visibility-readiness.controller';

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: CareerVerification.name, schema: CareerVerificationSchema },
      { name: CareerVisibility.name, schema: CareerVisibilitySchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
    ]),
  ],
  controllers: [CareerVerificationController, CareerVisibilityReadinessController],
  providers: [CareerVerificationService, CareerVisibilityService, CareerReadinessService],
  exports: [CareerVerificationService, CareerVisibilityService, CareerReadinessService],
})
export class CareerVerificationModule {}
