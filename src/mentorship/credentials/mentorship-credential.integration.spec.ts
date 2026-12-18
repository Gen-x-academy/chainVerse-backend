import { EventEmitter2 } from '@nestjs/event-emitter';
import { Connection, createConnection, Model } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import {
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
} from '../../common/errors';
import {
  MentorshipCredential,
  MentorshipCredentialDocument,
  MentorshipCredentialHistory,
  MentorshipCredentialHistoryDocument,
  MentorshipCredentialHistorySchema,
  MentorshipCredentialIssuer,
  MentorshipCredentialIssuerDocument,
  MentorshipCredentialIssuerSchema,
  MentorshipCredentialReason,
  MentorshipCredentialSchema,
  MentorshipCredentialStatus,
} from './schemas/mentorship-credential.schema';
import { MentorshipCredentialService } from './mentorship-credential.service';

describe('MentorshipCredentialService integration', () => {
  let replicaSet: MongoMemoryReplSet;
  let connection: Connection;
  let credentials: Model<MentorshipCredentialDocument>;
  let issuers: Model<MentorshipCredentialIssuerDocument>;
  let history: Model<MentorshipCredentialHistoryDocument>;
  let events: jest.Mocked<Pick<EventEmitter2, 'emit'>>;
  let service: MentorshipCredentialService;

  const issuedCredential = () => ({
    subjectId: 'student-123',
    credentialType: 'mentorship-completion',
    title: 'Smart Contract Mentorship',
    issuedAt: new Date(Date.now() - 60_000),
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
  });

  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    connection = await createConnection(replicaSet.getUri()).asPromise();
    credentials = connection.model<MentorshipCredentialDocument>(
      MentorshipCredential.name,
      MentorshipCredentialSchema,
    );
    issuers = connection.model<MentorshipCredentialIssuerDocument>(
      MentorshipCredentialIssuer.name,
      MentorshipCredentialIssuerSchema,
    );
    history = connection.model<MentorshipCredentialHistoryDocument>(
      MentorshipCredentialHistory.name,
      MentorshipCredentialHistorySchema,
    );
    events = { emit: jest.fn() };
    service = new MentorshipCredentialService(
      credentials,
      issuers,
      history,
      connection,
      events as unknown as EventEmitter2,
    );
    await Promise.all([
      credentials.syncIndexes(),
      issuers.syncIndexes(),
      history.syncIndexes(),
    ]);
  }, 120_000);

  beforeEach(async () => {
    await Promise.all([
      credentials.deleteMany({}),
      issuers.deleteMany({}),
      history.deleteMany({}),
    ]);
    events.emit.mockClear();
    await service.registerIssuer('issuer-1', 'admin-1');
    await service.registerIssuer('issuer-2', 'admin-1');
  });

  afterAll(async () => {
    await connection?.close();
    await replicaSet?.stop();
  });

  it('issues, revokes, publishes durable history, and replays idempotently', async () => {
    const issued = await service.issue('issuer-1', 'issue-key-0001', issuedCredential());
    const revoked = await service.revoke(
      issued.id,
      'issuer-1',
      'revoke-key-0001',
      {
        reason: MentorshipCredentialReason.OTHER,
        reasonDetails: 'The credential was issued in error.',
      },
    );
    const replay = await service.revoke(
      issued.id,
      'issuer-1',
      'revoke-key-0001',
      {
        reason: MentorshipCredentialReason.OTHER,
        reasonDetails: 'The credential was issued in error.',
      },
    );
    const verification = await service.verify(issued.id);

    expect(revoked.status).toBe(MentorshipCredentialStatus.REVOKED);
    expect(replay.id).toBe(revoked.id);
    expect(await history.countDocuments({})).toBe(2);
    expect(events.emit).toHaveBeenCalledTimes(2);
    expect(verification.history.map((entry) => entry.action)).toEqual([
      'issued',
      'revoked',
    ]);
    expect(verification).not.toHaveProperty('subjectId');
    expect(verification.history[1]).not.toHaveProperty('reasonDetails');
  });

  it('links a replacement and preserves the superseded record', async () => {
    const original = await service.issue(
      'issuer-1',
      'issue-key-0002',
      issuedCredential(),
    );
    const replacementDto = {
      ...issuedCredential(),
      subjectId: 'corrected-student-456',
      reason: MentorshipCredentialReason.INCORRECT_SUBJECT,
    };
    const replacement = await service.supersede(
      original.id,
      'issuer-1',
      'replace-key-0001',
      replacementDto,
    );
    const originalAfter = await service.getOwnedCredential(
      original.id,
      'issuer-1',
    );
    const replay = await service.supersede(
      original.id,
      'issuer-1',
      'replace-key-0001',
      replacementDto,
    );

    expect(originalAfter.status).toBe(MentorshipCredentialStatus.SUPERSEDED);
    expect(originalAfter.supersededBy).toBe(replacement.id);
    expect(replacement.supersedes).toBe(original.id);
    expect(replay.id).toBe(replacement.id);
    expect(await credentials.countDocuments({})).toBe(2);
    expect(await history.countDocuments({})).toBe(2);
  });

  it('denies unregistered issuers and prevents another issuer changing a credential', async () => {
    await expect(
      service.issue('unregistered', 'issue-key-0003', issuedCredential()),
    ).rejects.toBeInstanceOf(ForbiddenDomainException);

    const credential = await service.issue(
      'issuer-1',
      'issue-key-0004',
      issuedCredential(),
    );
    await expect(
      service.revoke(credential.id, 'issuer-2', 'revoke-key-0002', {
        reason: MentorshipCredentialReason.ISSUER_REQUEST,
      }),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(
      (await service.getOwnedCredential(credential.id, 'issuer-1')).status,
    ).toBe(MentorshipCredentialStatus.ACTIVE);
  });

  it('rejects idempotency-key reuse with different content', async () => {
    const credential = await service.issue(
      'issuer-1',
      'issue-key-0005',
      issuedCredential(),
    );
    await service.revoke(credential.id, 'issuer-1', 'revoke-key-0003', {
      reason: MentorshipCredentialReason.ISSUER_REQUEST,
    });

    await expect(
      service.revoke(credential.id, 'issuer-1', 'revoke-key-0003', {
        reason: MentorshipCredentialReason.FRAUDULENT_CREDENTIAL,
      }),
    ).rejects.toBeInstanceOf(ResourceConflictException);
  });

  it('rolls back a status change if its history record cannot be committed', async () => {
    const credential = await service.issue(
      'issuer-1',
      'issue-key-0006',
      issuedCredential(),
    );
    const createHistory = jest
      .spyOn(history, 'create')
      .mockRejectedValueOnce(new Error('history store unavailable'));

    await expect(
      service.revoke(credential.id, 'issuer-1', 'revoke-key-0004', {
        reason: MentorshipCredentialReason.ISSUED_IN_ERROR,
      }),
    ).rejects.toThrow('history store unavailable');

    expect(
      (await service.getOwnedCredential(credential.id, 'issuer-1')).status,
    ).toBe(MentorshipCredentialStatus.ACTIVE);
    createHistory.mockRestore();
  });

  it('denies an issuer after an administrator deactivates it', async () => {
    await service.deactivateIssuer('issuer-1', 'admin-1');

    await expect(
      service.issue('issuer-1', 'issue-key-0007', issuedCredential()),
    ).rejects.toBeInstanceOf(ForbiddenDomainException);
  });
});
