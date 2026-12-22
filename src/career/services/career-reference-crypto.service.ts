import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

const ENCRYPTION_AAD = 'chainverse:career-reference:contact:v1';
const INTENT_DOMAIN = 'chainverse:career-reference:referee-intent:v1';
const FINGERPRINT_DOMAIN = 'chainverse:career-reference:request-fingerprint:v1';
const DEDUPE_DOMAIN = 'chainverse:career-reference:active-request:v1';
const RECIPIENT_DOMAIN = 'chainverse:career-reference:recipient-identity:v1';
const INTENT_TTL_MAX_SECONDS = 30 * 24 * 60 * 60;

interface IntentPayload {
  v: 1;
  referenceId: string;
  refereeIdentity: string;
  expiresAt: number;
}

@Injectable()
export class CareerReferenceCryptoService {
  constructor(private readonly config: ConfigService) {}

  encryptContact(contact: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(ENCRYPTION_AAD));
    const ciphertext = Buffer.concat([
      cipher.update(contact, 'utf8'),
      cipher.final(),
    ]);
    return [
      'crf1',
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decryptContact(value: string): string {
    const [version, ivText, tagText, ciphertextText, ...extra] =
      value.split('.');
    if (
      version !== 'crf1' ||
      !ivText ||
      !tagText ||
      !ciphertextText ||
      extra.length
    ) {
      throw new Error('CAREER_REFERENCE_CONTACT_CIPHERTEXT_INVALID');
    }
    const key = this.encryptionKey();
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(ivText, 'base64url'),
      );
      decipher.setAAD(Buffer.from(ENCRYPTION_AAD));
      decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextText, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error('CAREER_REFERENCE_CONTACT_DECRYPTION_FAILED');
    }
  }

  requestFingerprint(value: unknown): string {
    return this.hmac(FINGERPRINT_DOMAIN, JSON.stringify(value));
  }

  activeDedupeKey(candidateId: string, scope: string): string {
    return this.hmac(DEDUPE_DOMAIN, `${candidateId}:${scope}`);
  }

  recipientFingerprint(contact: string): string {
    return this.hmac(RECIPIENT_DOMAIN, contact);
  }

  createIntent(
    referenceId: string,
    recipientFingerprint: string,
    expiresAt: Date,
  ): string {
    const payload: IntentPayload = {
      v: 1,
      referenceId,
      refereeIdentity: recipientFingerprint,
      expiresAt: Math.floor(expiresAt.getTime() / 1000),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${this.hmac(INTENT_DOMAIN, encoded)}`;
  }

  verifyIntent(intent: string, now = new Date()): IntentPayload | null {
    const [encoded, suppliedSignature, ...extra] = intent.split('.');
    if (!encoded || !suppliedSignature || extra.length) return null;
    const expected = this.hmac(INTENT_DOMAIN, encoded);
    const actualBytes = Buffer.from(suppliedSignature, 'base64url');
    const expectedBytes = Buffer.from(expected, 'base64url');
    if (
      actualBytes.length !== expectedBytes.length ||
      !timingSafeEqual(actualBytes, expectedBytes)
    ) {
      return null;
    }
    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as Partial<IntentPayload>;
      if (
        payload.v !== 1 ||
        typeof payload.referenceId !== 'string' ||
        !/^[a-f\d]{24}$/i.test(payload.referenceId) ||
        typeof payload.refereeIdentity !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(payload.refereeIdentity) ||
        typeof payload.expiresAt !== 'number' ||
        payload.expiresAt <= Math.floor(now.getTime() / 1000) ||
        payload.expiresAt > Math.floor(now.getTime() / 1000) + INTENT_TTL_MAX_SECONDS
      ) {
        return null;
      }
      return payload as IntentPayload;
    } catch {
      return null;
    }
  }

  private encryptionKey(): Buffer {
    const encoded = this.config.get<string>(
      'careerReference.encryptionKey',
    );
    if (!encoded) {
      throw new ServiceUnavailableException(
        {
          message: 'Reference contact encryption is not configured',
          errorCode: 'CAREER_REFERENCE_ENCRYPTION_NOT_CONFIGURED',
        },
      );
    }
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32 || key.toString('base64') !== encoded) {
      throw new ServiceUnavailableException(
        {
          message: 'Reference contact encryption key is invalid',
          errorCode: 'CAREER_REFERENCE_ENCRYPTION_KEY_INVALID',
        },
      );
    }
    return key;
  }

  private hmac(domain: string, value: string): string {
    const secret = this.config.get<string>('careerReference.intentSecret');
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException(
        {
          message: 'Reference intent signing is not configured',
          errorCode: 'CAREER_REFERENCE_INTENT_SIGNING_NOT_CONFIGURED',
        },
      );
    }
    const derivedKey = createHmac('sha256', secret)
      .update(domain)
      .digest();
    return createHmac('sha256', derivedKey).update(value).digest('base64url');
  }
}
