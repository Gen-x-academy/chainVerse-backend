import { MentorshipFieldEncryptionService } from './mentorship-field-encryption.service';
import { MENTORSHIP_SENSITIVE_FIELDS } from './sensitive-fields';

const keyV1 = Buffer.alloc(32, 1).toString('base64');
const keyV2 = Buffer.alloc(32, 2).toString('base64');

function cipher(keys: Record<string, string>, activeKeyId: string) {
  const config = {
    get: (name: string) =>
      name === 'mentorshipFieldEncryption.keys'
        ? JSON.stringify(keys)
        : name === 'mentorshipFieldEncryption.activeKeyId'
          ? activeKeyId
          : undefined,
  };
  return new MentorshipFieldEncryptionService(config as never);
}

describe('MentorshipFieldEncryptionService', () => {
  it('encrypts at rest and decrypts only for the matching field', () => {
    const encryption = cipher({ v1: keyV1 }, 'v1');
    const stored = encryption.encrypt('provider-secret', 'remoteJoinInstructions');

    expect(stored).not.toContain('provider-secret');
    expect(encryption.decrypt(stored, 'remoteJoinInstructions')).toBe(
      'provider-secret',
    );
    expect(() =>
      encryption.decrypt(stored, 'verifiedRelationshipRef'),
    ).toThrow('MENTORSHIP_FIELD_DECRYPTION_FAILED');
  });

  it('supports dual-key reads and active-key rewrapping', () => {
    const old = cipher({ v1: keyV1 }, 'v1');
    const stored = old.encrypt('identity-ref', 'verifiedRelationshipRef');
    const rotating = cipher({ v1: keyV1, v2: keyV2 }, 'v2');
    const rewrapped = rotating.rotate(stored, 'verifiedRelationshipRef');

    expect(rewrapped).not.toBe(stored);
    expect(rotating.decrypt(rewrapped, 'verifiedRelationshipRef')).toBe(
      'identity-ref',
    );
    expect(() => old.decrypt(rewrapped, 'verifiedRelationshipRef')).toThrow(
      'MENTORSHIP_FIELD_ENCRYPTION_KEY_UNAVAILABLE',
    );
  });

  it('supports plaintext legacy reads and rewraps them on migration', () => {
    const encryption = cipher({ v2: keyV2 }, 'v2');
    expect(encryption.decrypt('legacy note', 'privateNote')).toBe('legacy note');
    const migrated = encryption.rotate('legacy note', 'privateNote');
    expect(migrated).not.toBe('legacy note');
    expect(encryption.decrypt(migrated, 'privateNote')).toBe('legacy note');
  });

  it('fails closed when no valid active key is configured', () => {
    expect(() => cipher({}, 'v1').encrypt('secret', 'providerRef')).toThrow(
      'MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_UNAVAILABLE',
    );
  });

  it('classifies the mentorship data boundary', () => {
    expect(MENTORSHIP_SENSITIVE_FIELDS).toMatchObject({
      providerTokens: expect.arrayContaining(['remoteJoinInstructions']),
      identityReferences: expect.arrayContaining(['verifiedRelationshipRef']),
      privateNotes: expect.arrayContaining(['privateNote', 'internalNotes']),
      preciseLocations: expect.arrayContaining(['location.venueLabel']),
      evidenceKeys: expect.arrayContaining(['evidenceRefs', 'completionEvidence']),
      payoutDetails: expect.arrayContaining(['providerRef', 'transferId']),
    });
  });
});
