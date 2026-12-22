import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  EmployerProfile,
  EmployerProfileSchema,
} from '../career-employer/schemas/employer-profile.schema';
import { CareerModule } from '../career/career.module';
import {
  ProfessionalReference,
  ProfessionalReferenceSchema,
} from '../career/schemas/professional-reference.schema';
import { AuditModule } from '../common/audit/audit.module';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from '../organization-member/schemas/organization-member.schema';
import { CareerAttestationCryptoService } from './career-attestation-crypto.service';
import { CareerAttestationController } from './career-attestation.controller';
import {
  CareerAttestation,
  CareerAttestationSchema,
} from './career-attestation.schema';
import { CareerAttestationService } from './career-attestation.service';

/** CAREER-133: referee consent and signed attestations. */
@Module({
  imports: [
    AuditModule,
    CareerModule,
    MongooseModule.forFeature([
      { name: CareerAttestation.name, schema: CareerAttestationSchema },
      { name: ProfessionalReference.name, schema: ProfessionalReferenceSchema },
      { name: EmployerProfile.name, schema: EmployerProfileSchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
    ]),
  ],
  controllers: [CareerAttestationController],
  providers: [CareerAttestationService, CareerAttestationCryptoService],
  exports: [CareerAttestationService],
})
export class CareerAttestationModule {}
