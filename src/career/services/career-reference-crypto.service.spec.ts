import { ConfigService } from '@nestjs/config';
import { CareerReferenceCryptoService } from './career-reference-crypto.service';

describe('CareerReferenceCryptoService', () => {
  const key = Buffer.alloc(32, 7).toString('base64');
  const config = {
    get: (name: string) =>
      name === 'careerReference.encryptionKey'
        ? key
        : name === 'careerReference.intentSecret'
          ? 'intent-secret-for-career-reference-tests-32'
          : undefined,
  } as unknown as ConfigService;
  const service = new CareerReferenceCryptoService(config);

  it('encrypts contact with authenticated encryption and rejects tampering', () => {
    const contact = 'referee@example.test';
    const encrypted = service.encryptContact(contact);
    const envelope = encrypted.split('.');
    const tag = envelope[2] ?? '';
    envelope[2] = `${tag.startsWith('A') ? 'B' : 'A'}${tag.slice(1)}`;

    expect(encrypted).not.toContain(contact);
    expect(service.decryptContact(encrypted)).toBe(contact);
    expect(() => service.decryptContact(envelope.join('.'))).toThrow(
      'CAREER_REFERENCE_CONTACT_DECRYPTION_FAILED',
    );
  });

  it('verifies a purpose-bound intent and rejects tampered or expired intents', () => {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const recipientFingerprint = service.recipientFingerprint(
      'referee@example.test',
    );
    const intent = service.createIntent(
      '64b64c7b6f3a5a52f7a8c123',
      recipientFingerprint,
      expiresAt,
    );

    expect(service.verifyIntent(intent)).toMatchObject({
      referenceId: '64b64c7b6f3a5a52f7a8c123',
      refereeIdentity: recipientFingerprint,
    });
    const [payload, signature] = intent.split('.');
    const actualSignature = signature ?? '';
    expect(
      service.verifyIntent(
        `${payload}.${actualSignature.startsWith('A') ? 'B' : 'A'}${actualSignature.slice(1)}`,
      ),
    ).toBeNull();
    expect(
      service.verifyIntent(
        service.createIntent(
          '64b64c7b6f3a5a52f7a8c123',
          recipientFingerprint,
          new Date('2020-01-01T00:00:00.000Z'),
        ),
      ),
    ).toBeNull();
  });
});
