import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  MentorshipCredential,
  MentorshipCredentialHistory,
  MentorshipCredentialHistorySchema,
  MentorshipCredentialIssuer,
  MentorshipCredentialIssuerSchema,
  MentorshipCredentialSchema,
} from './schemas/mentorship-credential.schema';
import {
  MentorshipCredentialController,
  MentorshipCredentialIssuerController,
} from './mentorship-credential.controller';
import { MentorshipCredentialService } from './mentorship-credential.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MentorshipCredential.name, schema: MentorshipCredentialSchema },
      {
        name: MentorshipCredentialIssuer.name,
        schema: MentorshipCredentialIssuerSchema,
      },
      {
        name: MentorshipCredentialHistory.name,
        schema: MentorshipCredentialHistorySchema,
      },
    ]),
  ],
  controllers: [
    MentorshipCredentialController,
    MentorshipCredentialIssuerController,
  ],
  providers: [MentorshipCredentialService],
  exports: [MentorshipCredentialService],
})
export class MentorshipCredentialModule {}
