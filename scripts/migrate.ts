import mongoose from 'mongoose';

/**
 * Minimal deploy-time migration runner for Mongoose collections.
 * Each migration is keyed by a unique name; already-applied migrations are
 * skipped so the script is safe to re-run on every deploy. Closes #403.
 *
 * Usage:  npx ts-node scripts/migrate.ts
 */

interface MigrationDoc {
  name: string;
  appliedAt: Date;
}

const migrations: Array<{
  name: string;
  up: (db: mongoose.Connection) => Promise<void>;
}> = [
  {
    name: '001_add_isActive_to_users',
    async up(db) {
      await db
        .collection('users')
        .updateMany({ isActive: { $exists: false } }, { $set: { isActive: true } });
    },
  },
  {
    name: '002_rename_courseTitle_to_title',
    async up(db) {
      await db
        .collection('courses')
        .updateMany({ courseTitle: { $exists: true } }, { $rename: { courseTitle: 'title' } });
    },
  },
  {
    // CAPSTONE-035: versioned, typed proposal questions per call.
    name: '003_proposal_question_versions',
    async up(db) {
      const col = db.collection('proposalquestionversions');
      await col.createIndex(
        { tenantId: 1, callId: 1, questionKey: 1, version: 1 },
        { unique: true, name: 'uniq_question_version' }
      );
      await col.createIndex(
        { tenantId: 1, callId: 1, order: 1 },
        { name: 'idx_question_call_order' }
      );
      await col.createIndex(
        { tenantId: 1, callId: 1, status: 1 },
        { name: 'idx_question_call_status' }
      );
    },
  },
  {
    // CAPSTONE-036: proposal evidence attachments with scan/retention/deletion state.
    name: '004_proposal_evidence_attachments',
    async up(db) {
      const col = db.collection('proposalevidenceattachments');
      await col.createIndex(
        { tenantId: 1, proposalId: 1, checksum: 1, purpose: 1 },
        { unique: true, name: 'uniq_evidence_checksum_purpose' }
      );
      await col.createIndex(
        { tenantId: 1, proposalId: 1, deletionStatus: 1 },
        { name: 'idx_evidence_proposal_deletion' }
      );
      await col.createIndex(
        { tenantId: 1, scanState: 1, createdAt: 1 },
        { name: 'idx_evidence_scan_state' }
      );
      await col.createIndex(
        { tenantId: 1, retentionExpiresAt: 1 },
        { name: 'idx_evidence_retention' }
      );
    },
  },
  {
    // CAPSTONE-037: eligibility preflight evaluations (idempotent per proposal+call revision).
    name: '005_proposal_eligibility_preflights',
    async up(db) {
      const col = db.collection('proposaleligibilitypreflights');
      await col.createIndex(
        { tenantId: 1, proposalId: 1, callRevision: 1, requestKey: 1 },
        { unique: true, name: 'uniq_preflight_request' }
      );
      await col.createIndex(
        { tenantId: 1, proposalId: 1, createdAt: -1 },
        { name: 'idx_preflight_proposal_recent' }
      );
      await col.createIndex(
        { tenantId: 1, outcome: 1, createdAt: -1 },
        { name: 'idx_preflight_outcome' }
      );
    },
  },
  {
    // CAPSTONE-045: team conflict declarations and detection checks.
    name: '006_team_conflict_declarations',
    async up(db) {
      const declarations = db.collection('teamconflictdedarations');
      await declarations.createIndex(
        { tenantId: 1, teamId: 1, memberId: 1, counterpartId: 1, relationshipType: 1 },
        { unique: true, name: 'uniq_conflict_declaration' }
      );
      await declarations.createIndex(
        { tenantId: 1, teamId: 1, status: 1 },
        { name: 'idx_conflict_declaration_team_status' }
      );

      const checks = db.collection('teamconflictchecks');
      await checks.createIndex(
        { tenantId: 1, teamId: 1, checkKey: 1 },
        { unique: true, name: 'uniq_conflict_check_key' }
      );
      await checks.createIndex(
        { tenantId: 1, teamId: 1, createdAt: -1 },
        { name: 'idx_conflict_check_team_recent' }
      );
      await checks.createIndex(
        { tenantId: 1, outcome: 1, createdAt: -1 },
        { name: 'idx_conflict_check_outcome' }
      );
    },
  },
];

async function run() {
  const uri = process.env.MONGO_URI ?? 'mongodb://localhost:27017/chain-verse';
  await mongoose.connect(uri);
  const db = mongoose.connection;
  const col = db.collection<MigrationDoc>('_migrations');

  for (const migration of migrations) {
    const already = await col.findOne({ name: migration.name });
    if (already) {
      console.log(`skip  ${migration.name}`);
      continue;
    }
    await migration.up(db);
    await col.insertOne({ name: migration.name, appliedAt: new Date() });
    console.log(`apply ${migration.name}`);
  }

  await mongoose.disconnect();
}

run().catch((err) => { console.error(err); process.exit(1); });
