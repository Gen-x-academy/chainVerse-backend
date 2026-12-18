import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { OpenDisputeDto } from './open-dispute.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  stopAtFirstError: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: OpenDisputeDto });

describe('OpenDisputeDto', () => {
  it('accepts a valid payload', async () => {
    await expect(
      validate({
        engagementId: 'eng-1',
        respondentId: 'mentor-1',
        category: 'SESSION',
        claim: 'Session was not delivered.',
        heldAmount: 100,
        idempotencyKey: 'idem-1',
      }),
    ).resolves.toMatchObject({ engagementId: 'eng-1' });
  });

  it('rejects a bad payload', async () => {
    await expect(validate({ engagementId: 'eng-1' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
