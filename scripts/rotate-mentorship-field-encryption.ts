import { ConfigService } from '@nestjs/config';
import mongoose from 'mongoose';
import appConfig from '../src/config/app.config';
import { MentorshipFieldEncryptionService } from '../src/mentorship/shared/mentorship-field-encryption.service';

interface ProtectedField {
  path: string;
  context: string;
}

const COLLECTIONS: Record<string, ProtectedField[]> = {
  mentorship_programs: [
    { path: 'remoteJoinInstructions', context: 'remoteJoinInstructions' },
    { path: 'location.venueLabel', context: 'location.venueLabel' },
  ],
  mentorship_agreements: [
    { path: 'privateNote', context: 'privateNote' },
    { path: 'terms.evidenceRefs', context: 'evidenceRefs' },
  ],
  mentorship_conflict_checks: [
    { path: 'privateNotes', context: 'privateNotes' },
  ],
  mentorship_conflict_waivers: [
    { path: 'reason', context: 'reason' },
    { path: 'decisionNote', context: 'decisionNote' },
  ],
  mentorship_guardian_consents: [
    {
      path: 'verifiedRelationshipRef',
      context: 'verifiedRelationshipRef',
    },
  ],
  mentorship_safety_cases: [
    { path: 'description', context: 'description' },
    { path: 'internalNotes', context: 'internalNotes' },
  ],
  mentorship_safety_settings: [
    { path: 'trustedContacts.name', context: 'trustedContacts.name' },
    { path: 'trustedContacts.email', context: 'trustedContacts.email' },
  ],
  mentorship_action_items: [
    { path: 'completionEvidence', context: 'completionEvidence' },
  ],
  mentorship_disputes: [
    { path: 'reason', context: 'reason' },
    { path: 'response', context: 'response' },
    { path: 'evidenceRefs', context: 'evidenceRefs' },
  ],
  mentorship_escrow_fundings: [
    { path: 'providerRef', context: 'providerRef' },
  ],
  mentorship_refund_calculations: [
    { path: 'transferId', context: 'transferId' },
    { path: 'exception.reason', context: 'reason' },
    { path: 'exception.decisionNote', context: 'decisionNote' },
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rotateAtPath(
  value: unknown,
  path: string[],
  context: string,
  encryption: MentorshipFieldEncryptionService,
): unknown {
  if (path.length === 0) {
    if (typeof value === 'string') return encryption.rotate(value, context);
    if (Array.isArray(value)) {
      return value.map((item) =>
        typeof item === 'string' ? encryption.rotate(item, context) : item,
      );
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      rotateAtPath(item, path, context, encryption),
    );
  }
  if (!isRecord(value)) return value;

  const [key, ...remaining] = path;
  if (!(key in value)) return value;
  return {
    ...value,
    [key]: rotateAtPath(value[key], remaining, context, encryption),
  };
}

async function main(): Promise<void> {
  const config = appConfig();
  const encryption = new MentorshipFieldEncryptionService(
    new ConfigService({
      mentorshipFieldEncryption: config.mentorshipFieldEncryption,
    }),
  );
  await mongoose.connect(config.mongoUri);

  let total = 0;
  try {
    for (const [collectionName, fields] of Object.entries(COLLECTIONS)) {
      const collection = mongoose.connection.collection(collectionName);
      let updated = 0;
      for await (const document of collection.find({})) {
        const updates: Record<string, unknown> = {};
        const filter: Record<string, unknown> = { _id: document._id };
        const roots = new Map<string, unknown>();

        for (const field of fields) {
          const [root, ...remaining] = field.path.split('.');
          if (!(root in document)) continue;
          if (!roots.has(root)) roots.set(root, document[root]);
          const current = roots.get(root);
          roots.set(
            root,
            rotateAtPath(current, remaining, field.context, encryption),
          );
        }

        for (const [root, value] of roots) {
          const original = document[root];
          if (JSON.stringify(value) === JSON.stringify(original)) continue;
          updates[root] = value;
          filter[root] = original;
        }
        if (Object.keys(updates).length === 0) continue;

        const result = await collection.updateOne(filter, { $set: updates });
        if (result.matchedCount !== 1) {
          throw new Error(
            `MENTORSHIP_FIELD_ROTATION_CONCURRENT_UPDATE:${collectionName}`,
          );
        }
        updated += 1;
      }
      total += updated;
      console.info(`${collectionName}: rewrapped ${updated} document(s)`);
    }
  } finally {
    await mongoose.disconnect();
  }
  console.info(`Mentorship field rotation complete: ${total} document(s)`);
}

void main().catch((error: unknown) => {
  const reason =
    error instanceof Error &&
    error.message.startsWith('MENTORSHIP_FIELD_ROTATION_')
      ? error.message
      : 'MENTORSHIP_FIELD_ROTATION_FAILED';
  console.error(reason);
  process.exitCode = 1;
});
