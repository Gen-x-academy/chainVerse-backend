import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTermsConditionsManagementDto } from './create-terms-conditions-management.dto';

describe('terms and conditions management DTOs', () => {
  it('rejects invalid create payloads', async () => {
    const dto = plainToInstance(CreateTermsConditionsManagementDto, {
      description: 42,
      metadata: 'invalid',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['title', 'description', 'metadata']),
    );
  });
});
