import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { IssueCredentialDto } from './issue-credential.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  stopAtFirstError: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: IssueCredentialDto });

describe('IssueCredentialDto', () => {
  it('accepts a valid payload', async () => {
    await expect(
      validate({
        mentorId: 'mentor-1',
        menteeId: 'mentee-1',
        engagementId: 'eng-1',
        program: 'Mentorship Completion',
        outcome: 'Completed all milestones',
        completionRequirementsMet: true,
      }),
    ).resolves.toMatchObject({ engagementId: 'eng-1' });
  });

  it('rejects a bad payload', async () => {
    await expect(
      validate({ mentorId: 'mentor-1', completionRequirementsMet: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
