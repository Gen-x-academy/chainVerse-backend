# MENTOR-110: mentorship sensitive fields

Mentorship fields that can contain credentials, identity links, personal notes,
evidence object keys, private venue names, or payment references are classified
in `src/mentorship/shared/sensitive-fields.ts` and encrypted with
AES-256-GCM before persistence. Exact addresses, coordinates, and access codes
remain rejected; broad country/region/city discovery data remains intentionally
public.

The field encryption envelope stores a key ID, random 96-bit nonce, GCM
authentication tag, and ciphertext. The field path is authenticated as
additional data, so a value cannot be moved between protected fields. Service
read paths decrypt only where the existing authorization permits the clear
value; participant-safe snapshots continue to omit private fields.

## Configuration

Set `MENTORSHIP_FIELD_ENCRYPTION_KEYS` to a JSON object mapping stable key IDs
to base64-encoded, exactly 32-byte keys, and set
`MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_ID` to one of those IDs. A key can be
generated with:

```sh
openssl rand -base64 32
```

Keep the keyring in the deployment secret manager, not in source control. The
keyring is required in production. Writes fail closed if encryption is needed
but the active key is missing or invalid. Existing plaintext values can still
be read during migration, but all new or updated protected values are encrypted.

## Key rotation

1. Add the new key under a new ID while retaining the old key in the keyring.
2. Set `MENTORSHIP_FIELD_ENCRYPTION_ACTIVE_KEY_ID` to the new ID. New writes
   use it; old envelopes continue to decrypt by their stored key ID.
3. Run `npm run mentorship:rotate-field-encryption` to rewrap existing
   protected values and migrate legacy plaintext. The job compares each
   document's affected fields before writing; if a concurrent change is
   detected, it stops so the job can be safely rerun.
4. Confirm no stored envelopes use the old ID before removing that key.

Do not remove an old key while any envelope references it: reads intentionally
fail closed rather than returning ciphertext or pretending decryption worked.
