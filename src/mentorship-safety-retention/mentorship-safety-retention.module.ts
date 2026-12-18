import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MentorshipSafetyRetentionController } from './mentorship-safety-retention.controller';
import { MentorshipSafetyRetentionService } from './mentorship-safety-retention.service';
import { SafetyLegalHold, SafetyLegalHoldSchema } from './schemas/safety-legal-hold.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: SafetyLegalHold.name, schema: SafetyLegalHoldSchema }])],
  controllers: [MentorshipSafetyRetentionController],
  providers: [MentorshipSafetyRetentionService],
  exports: [MentorshipSafetyRetentionService],
})
export class MentorshipSafetyRetentionModule {}
