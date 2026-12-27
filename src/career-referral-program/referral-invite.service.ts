import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { canonicalize } from '../common/audit/audit.service';

const DOMAIN = 'chainverse:employer-referral:invite:v1';

export interface InvitePayload {
  v: 1;
  id: string;
  digest: string;
  /** Milliseconds since the epoch. */
  exp: number;
}

@Injectable()
export class ReferralInviteService {
  constructor(private readonly config: ConfigService) {}

  digest(value: unknown): string {
    return createHash('sha256').update(canonicalize(value)).digest('hex');
  }

  create(payload: Omit<InvitePayload, 'v'>): string {
    const encoded = Buffer.from(canonicalize({ v: 1, ...payload })).toString(
      'base64url',
    );
    return `${encoded}.${this.sign(encoded).toString('base64url')}`;
  }

  verify(invite: string): InvitePayload | null {
    const [encoded, signature, ...extra] = invite.split('.');
    if (!encoded || !signature || extra.length) return null;
    const expected = this.sign(encoded);
    const actual = Buffer.from(signature, 'base64url');
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      return null;
    }
    // Authenticated above, so the payload is one this service created.
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as InvitePayload;
    return payload.v === 1 && payload.exp > Date.now() ? payload : null;
  }

  /** Derives a key per domain, so CAREER-132 intents never verify here. */
  private sign(value: string): Buffer {
    const secret = this.config.get<string>('careerReference.intentSecret');
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException({
        message: 'Referral invite signing is not configured',
        errorCode: 'EMPLOYER_REFERRAL_SIGNING_NOT_CONFIGURED',
      });
    }
    const key = createHmac('sha256', secret).update(DOMAIN).digest();
    return createHmac('sha256', key).update(value).digest();
  }
}
