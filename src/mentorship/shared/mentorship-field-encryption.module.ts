import { Module } from '@nestjs/common';
import { MentorshipFieldEncryptionService } from './mentorship-field-encryption.service';

@Module({
  providers: [MentorshipFieldEncryptionService],
  exports: [MentorshipFieldEncryptionService],
})
export class MentorshipFieldEncryptionModule {}
