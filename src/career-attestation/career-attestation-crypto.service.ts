import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import { canonicalize } from '../common/audit/audit.service';

/**
 * Every use of the shared CAREER_REFERENCE_INTENT_SECRET derives its own key
 * from one of these domains, so a value minted for one purpose can never be
 * replayed as another (including as a CAREER-132 request intent).
 */
const PREFIX = 'chainverse:career-attestation:';
export type AttestationDomain =
  | 'signing-intent:v1'
  | 'management-intent:v1'
  | 'seal:v1'
  | 'issuer-ref:v1'
  | 'subject-ref:v1'
  | 'purpose:v1'
  | 'statement:v1'
  | 'content-fingerprint:v1';
const STATEMENT_AAD = `${PREFIX}statement-ciphertext:v1`;

export interface AttestationIntent {
  id: string;
  /** Pseudonymous issuer reference of the referee the intent was issued to. */
  iss: string;
  /** Content version the intent covers. */
  ver: number;
  digest: string;
  exp: number;
}

@Injectable()
export class CareerAttestationCryptoService {
  constructor(private readonly config: ConfigService) {}

  digest(value: unknown): string {
    return createHash('sha256').update(canonicalize(value)).digest('hex');
  }

  mac(domain: AttestationDomain, value: unknown): string {
    const secret = this.config.get<string>('careerReference.intentSecret');
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException({
        message: 'Reference intent signing is not configured',
        errorCode: 'CAREER_REFERENCE_INTENT_SIGNING_NOT_CONFIGURED',
      });
    }
    const key = createHmac('sha256', secret)
      .update(PREFIX + domain)
      .digest();
    return createHmac('sha256', key)
      .update(canonicalize(value))
      .digest('base64url');
  }

  macEquals(actual: string, expected: string): boolean {
    const a = Buffer.from(actual);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  createIntent(
    domain: 'signing-intent:v1' | 'management-intent:v1',
    intent: AttestationIntent,
  ): string {
    const encoded = Buffer.from(canonicalize(intent)).toString('base64url');
    return `${encoded}.${this.mac(domain, encoded)}`;
  }

  verifyIntent(
    domain: 'signing-intent:v1' | 'management-intent:v1',
    token: string,
    now = Date.now(),
  ): AttestationIntent | null {
    const [encoded, signature, ...extra] = token.split('.');
    if (!encoded || !signature || extra.length) return null;
    if (!this.macEquals(signature, this.mac(domain, encoded))) return null;
    // Authenticated above, so the payload shape is one this service wrote.
    const intent = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as AttestationIntent;
    return intent.exp > now ? intent : null;
  }

  encryptStatements(
    statements: Record<string, string>,
    id: string,
    version: number,
  ): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(`${STATEMENT_AAD}:${id}:${version}`));
    const body = Buffer.concat([
      cipher.update(JSON.stringify(statements), 'utf8'),
      cipher.final(),
    ]);
    return ['cas1', iv, cipher.getAuthTag(), body]
      .map((part) =>
        typeof part === 'string' ? part : part.toString('base64url'),
      )
      .join('.');
  }

  decryptStatements(
    value: string,
    id: string,
    version: number,
  ): Record<string, string> {
    const [, iv, tag, body] = value
      .split('.')
      .map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), iv);
    decipher.setAAD(Buffer.from(`${STATEMENT_AAD}:${id}:${version}`));
    decipher.setAuthTag(tag);
    return JSON.parse(
      Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'),
    ) as Record<string, string>;
  }

  private encryptionKey(): Buffer {
    const encoded = this.config.get<string>('careerReference.encryptionKey');
    const key = Buffer.from(encoded ?? '', 'base64');
    if (key.length !== 32) {
      throw new ServiceUnavailableException({
        message: 'Reference encryption is not configured',
        errorCode: 'CAREER_REFERENCE_ENCRYPTION_NOT_CONFIGURED',
      });
    }
    return key;
  }
}
