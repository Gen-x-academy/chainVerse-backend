import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTutorJwtAuthDto } from './create-tutor-jwt-auth.dto';
import { UpdateTutorJwtAuthDto } from './update-tutor-jwt-auth.dto';

describe('CreateTutorJwtAuthDto', () => {
  const valid = {
    title: 'Test Title',
    description: 'Test description',
    metadata: { key: 'value' },
  };

  it('accepts a valid DTO', async () => {
    const instance = plainToInstance(CreateTutorJwtAuthDto, valid);
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });

  it('rejects missing title', async () => {
    const instance = plainToInstance(CreateTutorJwtAuthDto, { description: 'test' });
    const errors = await validate(instance);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });

  it('rejects empty title', async () => {
    const instance = plainToInstance(CreateTutorJwtAuthDto, { title: '' });
    const errors = await validate(instance);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });

  it('accepts valid DTO without description', async () => {
    const instance = plainToInstance(CreateTutorJwtAuthDto, { title: 'Test' });
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });
});

describe('UpdateTutorJwtAuthDto (PartialType)', () => {
  it('accepts an empty or partial update', async () => {
    const instance = plainToInstance(UpdateTutorJwtAuthDto, {});
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });

  it('accepts partial update with title', async () => {
    const instance = plainToInstance(UpdateTutorJwtAuthDto, { title: 'New Title' });
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });

  it('accepts partial update with description', async () => {
    const instance = plainToInstance(UpdateTutorJwtAuthDto, { description: 'New description' });
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });

  it('accepts partial update with metadata', async () => {
    const instance = plainToInstance(UpdateTutorJwtAuthDto, { metadata: { key: 'value' } });
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });

  it('still validates the fields it is given', async () => {
    const instance = plainToInstance(UpdateTutorJwtAuthDto, { title: '' });
    const errors = await validate(instance);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });
});
