import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ChangeMentorshipCredentialDto,
  CreateMentorshipCredentialDto,
} from './credential.dto';

describe('mentorship credential DTOs', () => {
  it('rejects invalid credential fields and missing details for "other"', async () => {
    const createDto = plainToInstance(CreateMentorshipCredentialDto, {
      subjectId: '',
      credentialType: 8,
      title: 'A title',
      issuedAt: 'not-a-date',
    });
    const changeDto = plainToInstance(ChangeMentorshipCredentialDto, {
      reason: 'other',
    });

    expect(await validate(createDto)).not.toHaveLength(0);
    expect(await validate(changeDto)).not.toHaveLength(0);
  });
});
