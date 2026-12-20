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

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: CareerProfile.name, schema: CareerProfileSchema },
      { name: SkillTaxonomy.name, schema: SkillTaxonomySchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
    ]),
  ],
  controllers: [CareerProfileController, SkillTaxonomyController],
  providers: [CareerProfileService, SkillTaxonomyService],
  exports: [CareerProfileService, SkillTaxonomyService],
})
export class CareerModule {}
