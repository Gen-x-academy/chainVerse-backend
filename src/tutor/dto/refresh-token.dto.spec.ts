import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RefreshTokenDto } from './refresh-token.dto';

/** Exactly the pipe configured in src/main.ts. */
const globalPipe = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
    stopAtFirstError: true,
  });

const validToken = () => new JwtService({ secret: 's3cret' }).sign({ sub: 'tutor-1', type: 'refresh' });

async function pipeResult(body: unknown) {
  return globalPipe().transform(body, { type: 'body', metatype: RefreshTokenDto });
}

describe('tutor RefreshTokenDto', () => {
  describe('validate() on a bad payload', () => {
    it.each([
      ['missing refreshToken', {}],
      ['empty string', { refreshToken: '' }],
      ['whitespace only', { refreshToken: '   ' }],
      ['not a JWT', { refreshToken: 'not-a-jwt' }],
      ['non-string', { refreshToken: 12345 }],
      ['null', { refreshToken: null }],
      ['absurdly long', { refreshToken: 'a.'.repeat(3000) + 'b' }],
    ])('returns errors for %s', async (_name, payload) => {
      const errors = await validate(plainToInstance(RefreshTokenDto, payload));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].property).toBe('refreshToken');
    });

    it('returns no errors for a real signed token', async () => {
      const errors = await validate(plainToInstance(RefreshTokenDto, { refreshToken: validToken() }));
      expect(errors).toHaveLength(0);
    });
  });

  describe('through the production ValidationPipe (400 with clear messages)', () => {
    it('accepts a valid token (it must not be stripped or rejected as non-whitelisted)', async () => {
      const token = validToken();
      const result = (await pipeResult({ refreshToken: token })) as RefreshTokenDto;
      expect(result).toBeInstanceOf(RefreshTokenDto);
      expect(result.refreshToken).toBe(token);
    });

    it.each([
      ['missing', {}],
      ['empty', { refreshToken: '' }],
      ['not a JWT', { refreshToken: 'abc' }],
      ['unknown extra field', { refreshToken: validToken(), role: 'admin' }],
    ])('400 for %s', async (_name, body) => {
      await expect(pipeResult(body)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('explains what is wrong without echoing the submitted value', async () => {
      const secretish = 'definitely-not-a-jwt-SECRETVALUE';
      const err = (await pipeResult({ refreshToken: secretish }).catch((e: BadRequestException) => e)) as BadRequestException;
      const text = JSON.stringify(err.getResponse());
      expect(text).toMatch(/refreshToken/);
      expect(text).not.toContain('SECRETVALUE');
    });
  });
});
