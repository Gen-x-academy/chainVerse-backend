import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CourseDiscoveryController } from './course-discovery.controller';
import { CourseDiscoveryService } from './course-discovery.service';
import { Course, CourseSchema } from '../admin-course/schemas/course.schema';
import { PaginationModule } from '../common/pagination/pagination.module';
import { DiscoveryProtectionModule } from './discovery-protection/discovery-protection.module';
import { ResearchThemeSubscriptionsModule } from '../research-theme-subscriptions/research-theme-subscriptions.module';
import { CapstoneProposalsModule } from '../capstone-proposals/capstone-proposals.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Course.name, schema: CourseSchema }]),
    PaginationModule,
    DiscoveryProtectionModule,
    ResearchThemeSubscriptionsModule,
    CapstoneProposalsModule,
  ],
  controllers: [CourseDiscoveryController],
  providers: [CourseDiscoveryService],
  exports: [
    CourseDiscoveryService,
    DiscoveryProtectionModule,
    ResearchThemeSubscriptionsModule,
    CapstoneProposalsModule,
  ],
})
export class CourseDiscoveryModule {}