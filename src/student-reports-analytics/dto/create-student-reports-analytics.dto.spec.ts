import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateStudentReportsAnalyticsDto } from './create-student-reports-analytics.dto';

/** Mirrors the global ValidationPipe configured in src/main.ts. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  stopAtFirstError: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: CreateStudentReportsAnalyticsDto });

describe('CreateStudentReportsAnalyticsDto', () => {
  it('accepts a valid payload', async () => {
    await expect(
      validate({ title: 'Weekly engagement report', description: 'Summary', metadata: { cohort: '2026-Q2' } }),
    ).resolves.toMatchObject({ title: 'Weekly engagement report' });
  });

  it('rejects a bad payload', async () => {
    await expect(validate({ description: 'missing title' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects unknown fields', async () => {
    await expect(
      validate({ title: 'Ok', injected: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
