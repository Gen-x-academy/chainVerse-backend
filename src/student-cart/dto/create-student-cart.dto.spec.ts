import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateStudentCartDto } from './create-student-cart.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  stopAtFirstError: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: CreateStudentCartDto });

describe('CreateStudentCartDto', () => {
  it('accepts a valid payload', async () => {
    await expect(validate({ courseId: '507f1f77bcf86cd799439011' })).resolves.toMatchObject({
      courseId: '507f1f77bcf86cd799439011',
    });
  });

  it('rejects a bad payload', async () => {
    await expect(validate({ courseId: '' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
