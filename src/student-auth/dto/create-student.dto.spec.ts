import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateStudentDto } from './create-student.dto';

/** Mirrors the global ValidationPipe configured in src/main.ts. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  stopAtFirstError: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: CreateStudentDto });

describe('CreateStudentDto', () => {
  it('accepts a valid payload', async () => {
    await expect(
      validate({
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane.doe@example.com',
        password: 'SecurePass1!',
      }),
    ).resolves.toMatchObject({ email: 'jane.doe@example.com' });
  });

  it('rejects a bad payload', async () => {
    await expect(
      validate({ firstName: 'Jane', email: 'not-an-email', password: 'short' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
