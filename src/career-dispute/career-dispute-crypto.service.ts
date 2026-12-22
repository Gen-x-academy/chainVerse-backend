import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import { canonicalize } from '../common/audit/audit.service';

const PREFIX = 'chainverse:career-dispute';
type Domain = 'party-intent:v1' | 'content:v1' | 'history:v1' | 'request:v1';

export interface PartyIntent {
  /** Dispute id. */
  id: string;
  /** Party key the holder may act as. */
  party: string;
  exp: number;
}

@Injectable()
export class CareerDisputeCryptoService {
  constructor(private readonly config: ConfigService) {}

  /** Every use derives its own key, so values never cross domains. */
  mac(domain: Domain, value: unknown): string {
    const secret = this.config.get<string>('careerReference.intentSecret');
    if (!secret || secret.length < 32) throw notConfigured();
    const key = createHmac('sha256', secret)
      .update(`${PREFIX}:${domain}`)
      .digest();
    return createHmac('sha256', key)
      .update(canonicalize(value))
      .digest('base64url');
  }

  createPartyIntent(payload: PartyIntent): string {
    const encoded = Buffer.from(canonicalize(payload)).toString('base64url');
    return `${encoded}.${this.mac('party-intent:v1', encoded)}`;
  }

  verifyPartyIntent(intent: string): PartyIntent | null {
    const [encoded, signature, ...extra] = intent.split('.');
    if (!encoded || !signature || extra.length) return null;
    const expected = Buffer.from(this.mac('party-intent:v1', encoded));
    const actual = Buffer.from(signature);
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      return null;
    }
    // Authenticated above, so the payload is one this service created.
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as PartyIntent;
    return payload.exp > Date.now() ? payload : null;
  }

  /** The context binds a ciphertext to one entry of one dispute. */
  encrypt(text: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    cipher.setAAD(Buffer.from(`${PREFIX}:private-text:v1:${context}`));
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), body]
      .map((part) => part.toString('base64url'))
      .join('.');
  }

  decrypt(value: string, context: string): string {
    const [iv, tag, body] = value
      .split('.')
      .map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), iv);
    decipher.setAAD(Buffer.from(`${PREFIX}:private-text:v1:${context}`));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString(
      'utf8',
    );
  }

  private encryptionKey(): Buffer {
    const key = Buffer.from(
      this.config.get<string>('careerReference.encryptionKey') ?? '',
      'base64',
    );
    if (key.length !== 32) throw notConfigured();
    return key;
  }
}

const notConfigured = () =>
  new ServiceUnavailableException({
    message: 'Dispute encryption or signing is not configured',
    errorCode: 'CAREER_DISPUTE_CRYPTO_NOT_CONFIGURED',
  });
