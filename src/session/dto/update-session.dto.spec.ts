import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateSessionDto } from './update-session.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  stopAtFirstError: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: UpdateSessionDto });

describe('UpdateSessionDto', () => {
  it('accepts a valid payload', async () => {
    await expect(validate({ isActive: true })).resolves.toMatchObject({ isActive: true });
  });

  it('rejects a bad payload', async () => {
    await expect(validate({ isActive: 'yes' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
