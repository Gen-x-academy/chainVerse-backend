import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../common/audit/audit.module';
import { CareerProfile, CareerProfileSchema } from './schemas/career-profile.schema';
import { SkillTaxonomy, SkillTaxonomySchema } from './schemas/skill-taxonomy.schema';
import { CareerProfileService } from './services/career-profile.service';
import { SkillTaxonomyService } from './services/skill-taxonomy.service';
import { CareerProfileController } from './controllers/career-profile.controller';
import { SkillTaxonomyController } from './controllers/skill-taxonomy.controller';
import { OrganizationMember, OrganizationMemberSchema } from '../organization-member/schemas/organization-member.schema';
import { ProfessionalReference, ProfessionalReferenceSchema } from './schemas/professional-reference.schema';
import { EmployerProfile, EmployerProfileSchema } from '../career-employer/schemas/employer-profile.schema';
import { MentorshipBlock, MentorshipBlockSchema } from '../mentorship/blocking/schemas/blocking.schema';
import { ProfessionalReferenceController } from './controllers/professional-reference.controller';
import { ProfessionalReferenceService } from './services/professional-reference.service';
import { CareerReferenceCryptoService } from './services/career-reference-crypto.service';
import { CareerReferenceDeliveryService } from './services/career-reference-delivery.service';
import { Student, StudentSchema } from '../student-auth/schemas/student.schema';
import { Tutor, TutorSchema } from '../tutor/schemas/tutor.schema';

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: CareerProfile.name, schema: CareerProfileSchema },
      { name: SkillTaxonomy.name, schema: SkillTaxonomySchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
      { name: ProfessionalReference.name, schema: ProfessionalReferenceSchema },
      { name: EmployerProfile.name, schema: EmployerProfileSchema },
      { name: MentorshipBlock.name, schema: MentorshipBlockSchema },
      { name: Student.name, schema: StudentSchema },
      { name: Tutor.name, schema: TutorSchema },
    ]),
  ],
  controllers: [
    CareerProfileController,
    SkillTaxonomyController,
    ProfessionalReferenceController,
  ],
  providers: [
    CareerProfileService,
    SkillTaxonomyService,
    ProfessionalReferenceService,
    CareerReferenceCryptoService,
    CareerReferenceDeliveryService,
  ],
  exports: [
    CareerProfileService,
    SkillTaxonomyService,
    ProfessionalReferenceService,
    CareerReferenceCryptoService,
  ],
})
export class CareerModule {}
