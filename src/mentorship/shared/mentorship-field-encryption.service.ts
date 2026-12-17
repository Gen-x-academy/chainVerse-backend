import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const PREFIX = 'mfe:v1:';
const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

interface EncryptedFieldEnvelope {
  keyId: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

interface KeySet {
  activeKeyId: string;
  keys: Map<string, Buffer>;
}

/**
 * Application-level AES-256-GCM field encryption for mentorship data.
 * The envelope carries a key ID so deployments can retain old keys for reads
 * while writing with a newly selected active key.
 */
@Injectable()
export class MentorshipFieldEncryptionService {
  constructor(private readonly config: ConfigService) {}

  encrypt(value: string, field: string): string {
    const keySet = this.keySet();
    const existing = this.envelope(value);
    const plaintext = existing ? this.decrypt(value, field) : value;
    if (existing?.keyId === keySet.activeKeyId) return value;
    const activeKey = keySet.keys.get(keySet.activeKeyId);
    if (!activeKey) {
      throw new Error('MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_UNAVAILABLE');
    }
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, activeKey, iv);
    cipher.setAAD(Buffer.from(`mentorship:${field}`, 'utf8'));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return (
      PREFIX +
      Buffer.from(
        JSON.stringify({
          keyId: keySet.activeKeyId,
          iv: iv.toString('base64'),
          authTag: cipher.getAuthTag().toString('base64'),
          ciphertext: ciphertext.toString('base64'),
        } satisfies EncryptedFieldEnvelope),
      ).toString('base64')
    );
  }

  decrypt(value: string, field: string): string {
    const envelope = this.envelope(value);
    if (!envelope) return value;

    const keySet = this.keySet();
    const key = keySet.keys.get(envelope.keyId);
    if (!key) throw new Error('MENTORSHIP_FIELD_ENCRYPTION_KEY_UNAVAILABLE');
    try {
      const decipher = createDecipheriv(
        ALGORITHM,
        key,
        Buffer.from(envelope.iv, 'base64'),
      );
      decipher.setAAD(Buffer.from(`mentorship:${field}`, 'utf8'));
      decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
      return Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error('MENTORSHIP_FIELD_DECRYPTION_FAILED');
    }
  }

  encryptNullable(
    value: string | null | undefined,
    field: string,
  ): string | null | undefined {
    return value == null ? value : this.encrypt(value, field);
  }

  decryptNullable(
    value: string | null | undefined,
    field: string,
  ): string | null | undefined {
    return value == null ? value : this.decrypt(value, field);
  }

  encryptArray(values: string[], field: string): string[] {
    return values.map((value) => this.encrypt(value, field));
  }

  decryptArray(values: string[], field: string): string[] {
    return values.map((value) => this.decrypt(value, field));
  }

  rotateNullable(
    value: string | null | undefined,
    field: string,
  ): string | null | undefined {
    return value == null ? value : this.rotate(value, field);
  }

  rotateArray(values: string[], field: string): string[] {
    return values.map((value) => this.rotate(value, field));
  }

  /** Rewraps legacy plaintext or ciphertext under the configured active key. */
  rotate(value: string, field: string): string {
    return this.encrypt(this.decrypt(value, field), field);
  }

  private envelope(value: string): EncryptedFieldEnvelope | null {
    if (!value.startsWith(PREFIX)) return null;
    try {
      const parsed = JSON.parse(
        Buffer.from(value.slice(PREFIX.length), 'base64').toString('utf8'),
      ) as Partial<EncryptedFieldEnvelope>;
      if (
        typeof parsed.keyId !== 'string' ||
        !KEY_ID_PATTERN.test(parsed.keyId) ||
        typeof parsed.iv !== 'string' ||
        typeof parsed.authTag !== 'string' ||
        typeof parsed.ciphertext !== 'string'
      ) {
        throw new Error();
      }
      return parsed as EncryptedFieldEnvelope;
    } catch {
      throw new Error('MENTORSHIP_FIELD_ENVELOPE_INVALID');
    }
  }

  private keySet(): KeySet {
    const configured = this.config.get<string>(
      'mentorshipFieldEncryption.keys',
    );
    const activeKeyId = this.config.get<string>(
      'mentorshipFieldEncryption.activeKeyId',
    );
    if (!configured || !activeKeyId || !KEY_ID_PATTERN.test(activeKeyId)) {
      throw new Error('MENTORSHIP_FIELD_ENCRYPTION_NOT_CONFIGURED');
    }

    let rawKeys: Record<string, unknown>;
    try {
      rawKeys = JSON.parse(configured) as Record<string, unknown>;
    } catch {
      throw new Error('MENTORSHIP_FIELD_ENCRYPTION_KEYS_INVALID');
    }
    if (!rawKeys || typeof rawKeys !== 'object' || Array.isArray(rawKeys)) {
      throw new Error('MENTORSHIP_FIELD_ENCRYPTION_KEYS_INVALID');
    }

    const keys = new Map<string, Buffer>();
    for (const [keyId, encoded] of Object.entries(rawKeys)) {
      if (!KEY_ID_PATTERN.test(keyId) || typeof encoded !== 'string') {
        throw new Error('MENTORSHIP_FIELD_ENCRYPTION_KEYS_INVALID');
      }
      const bytes = Buffer.from(encoded, 'base64');
      if (bytes.length !== 32 || bytes.toString('base64') !== encoded) {
        throw new Error('MENTORSHIP_FIELD_ENCRYPTION_KEYS_INVALID');
      }
      keys.set(keyId, bytes);
    }
    if (!keys.has(activeKeyId)) {
      throw new Error('MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_UNAVAILABLE');
    }
    return { activeKeyId, keys };
  }
}
