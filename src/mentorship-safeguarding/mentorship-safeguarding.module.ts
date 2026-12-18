import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MentorshipSafeguardingController } from './mentorship-safeguarding.controller';
import { MentorshipSafeguardingService } from './mentorship-safeguarding.service';
import { SafeguardingCase, SafeguardingCaseSchema } from './schemas/safeguarding-case.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: SafeguardingCase.name, schema: SafeguardingCaseSchema }])],
  controllers: [MentorshipSafeguardingController],
  providers: [MentorshipSafeguardingService],
  exports: [MentorshipSafeguardingService],
})
export class MentorshipSafeguardingModule {}
