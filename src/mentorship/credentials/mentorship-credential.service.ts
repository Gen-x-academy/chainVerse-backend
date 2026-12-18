import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { metrics, Counter } from '@opentelemetry/api';
import {
  ClientSession,
  Connection,
  Model,
  Types,
  isValidObjectId,
} from 'mongoose';
import {
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
  ValidationDomainException,
} from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes.enum';
import { DomainEvents } from '../../events/event-names';
import {
  ChangeMentorshipCredentialDto,
  CreateMentorshipCredentialDto,
  SupersedeMentorshipCredentialDto,
} from './dto/credential.dto';
import {
  MentorshipCredential,
  MentorshipCredentialAction,
  MentorshipCredentialDocument,
  MentorshipCredentialHistory,
  MentorshipCredentialHistoryDocument,
  MentorshipCredentialIssuer,
  MentorshipCredentialIssuerDocument,
  MentorshipCredentialReason,
  MentorshipCredentialStatus,
} from './schemas/mentorship-credential.schema';

const DUPLICATE_KEY = 11000;

interface CredentialView {
  id: string;
  subjectId: string;
  issuerId: string;
  credentialType: string;
  title: string;
  description: string | null;
  externalCredentialId: string | null;
  issuedAt: string;
  expiresAt: string | null;
  status: MentorshipCredentialStatus;
  supersedes: string | null;
  supersededBy: string | null;
  statusChangedAt: string | null;
  revocationReason: MentorshipCredentialReason | null;
  revocationDetails: string | null;
}

@Injectable()
export class MentorshipCredentialService {
  private readonly logger = new Logger(MentorshipCredentialService.name);
  private readonly meter = metrics.getMeter('chainverse.mentorship');
  private readonly transitions: Counter = this.meter.createCounter(
    'mentorship_credential_transitions_total',
    { description: 'Credential issues, revocations and supersessions' },
  );
  private readonly replays: Counter = this.meter.createCounter(
    'mentorship_credential_replays_total',
    { description: 'Credential mutations served from the durable history' },
  );
  private readonly rejections: Counter = this.meter.createCounter(
    'mentorship_credential_rejections_total',
    { description: 'Rejected credential mutations, keyed by stable error code' },
  );

  constructor(
    @InjectModel(MentorshipCredential.name)
    private readonly credentials: Model<MentorshipCredentialDocument>,
    @InjectModel(MentorshipCredentialIssuer.name)
    private readonly issuers: Model<MentorshipCredentialIssuerDocument>,
    @InjectModel(MentorshipCredentialHistory.name)
    private readonly history: Model<MentorshipCredentialHistoryDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly events: EventEmitter2,
  ) {}

  async registerIssuer(issuerId: string, registeredBy: string) {
    this.validateIssuerId(issuerId);
    const issuer = await this.issuers
      .findOneAndUpdate(
        { issuerId },
        {
          $set: { active: true, updatedBy: registeredBy, deactivatedAt: null },
          $setOnInsert: { issuerId, registeredBy },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      )
      .exec();
    if (!issuer) {
      throw new Error('Registered credential issuer was not returned after upsert.');
    }
    return this.issuerView(issuer);
  }

  async deactivateIssuer(issuerId: string, changedBy: string) {
    this.validateIssuerId(issuerId);
    const existing = await this.issuers.findOne({ issuerId }).exec();
    if (!existing) {
      throw new ResourceNotFoundException(
        'Credential issuer was not found.',
        ErrorCode.RES_MENTOR_CREDENTIAL_ISSUER_NOT_FOUND,
      );
    }
    if (!existing.active) return this.issuerView(existing);

    const changed = await this.issuers
      .findOneAndUpdate(
        { issuerId, active: true },
        {
          $set: {
            active: false,
            updatedBy: changedBy,
            deactivatedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();
    if (changed) return this.issuerView(changed);

    const winner = await this.issuers.findOne({ issuerId }).exec();
    if (winner) return this.issuerView(winner);
    throw new ResourceNotFoundException(
      'Credential issuer was not found.',
      ErrorCode.RES_MENTOR_CREDENTIAL_ISSUER_NOT_FOUND,
    );
  }

  async issue(
    issuerId: string,
    idempotencyKey: string,
    dto: CreateMentorshipCredentialDto,
  ): Promise<CredentialView> {
    this.validateCredentialDates(dto.issuedAt, dto.expiresAt);
    const requestHash = this.requestHash(
      'issue',
      this.credentialFields(dto),
    );
    await this.assertActiveIssuer(issuerId);

    const replay = await this.findReplay(issuerId, idempotencyKey, requestHash);
    if (replay) return this.replayCredential(replay);

    const id = new Types.ObjectId();
    try {
      const result = await this.inTransaction(async (session) => {
        await this.assertActiveIssuer(issuerId, session);
        const replayInTransaction = await this.findReplay(
          issuerId,
          idempotencyKey,
          requestHash,
          session,
        );
        if (replayInTransaction) {
          const credential = await this.findCredentialById(
            replayInTransaction.resultCredentialId.toString(),
            session,
          );
          return { credential, history: replayInTransaction, replay: true };
        }

        const [credential] = await this.credentials.create(
          [
            {
              _id: id,
              ...this.credentialFields(dto),
              issuerId,
              status: MentorshipCredentialStatus.ACTIVE,
              creationIdempotencyKey: idempotencyKey,
              creationRequestHash: requestHash,
            },
          ],
          { session },
        );
        const [event] = await this.history.create(
          [
            {
              credentialId: id,
              issuerId,
              actorId: issuerId,
              action: MentorshipCredentialAction.ISSUED,
              resultCredentialId: id,
              idempotencyKey,
              requestHash,
            },
          ],
          { session },
        );
        return { credential, history: event, replay: false };
      });

      if (result.replay) {
        this.recordReplay('issue', result.credential.id);
      } else {
        this.publishChange(result.history, result.credential);
      }
      return this.toCredentialView(result.credential);
    } catch (error) {
      if (!this.isDuplicateKey(error)) throw error;
      const concurrentReplay = await this.findReplay(
        issuerId,
        idempotencyKey,
        requestHash,
      );
      if (!concurrentReplay) throw error;
      return this.replayCredential(concurrentReplay);
    }
  }

  async revoke(
    credentialId: string,
    issuerId: string,
    idempotencyKey: string,
    dto: ChangeMentorshipCredentialDto,
  ): Promise<CredentialView> {
    this.validateReason(dto.reason, dto.reasonDetails);
    const requestHash = this.requestHash('revoke', {
      credentialId,
      reason: dto.reason,
      reasonDetails: dto.reasonDetails ?? null,
    });
    await this.assertActiveIssuer(issuerId);

    const replay = await this.findReplay(issuerId, idempotencyKey, requestHash);
    if (replay) return this.replayCredential(replay);

    const result = await this.inTransaction(async (session) => {
      await this.assertActiveIssuer(issuerId, session);
      const replayInTransaction = await this.findReplay(
        issuerId,
        idempotencyKey,
        requestHash,
        session,
      );
      if (replayInTransaction) {
        const credential = await this.findCredentialById(
          replayInTransaction.resultCredentialId.toString(),
          session,
        );
        return { credential, history: replayInTransaction, replay: true };
      }

      const credential = await this.updateActiveCredential(
        credentialId,
        issuerId,
        {
          status: MentorshipCredentialStatus.REVOKED,
          statusChangedAt: new Date(),
          revocationReason: dto.reason,
          revocationDetails: dto.reasonDetails ?? null,
        },
        session,
      );
      const [event] = await this.history.create(
        [
          {
            credentialId: credential._id,
            issuerId,
            actorId: issuerId,
            action: MentorshipCredentialAction.REVOKED,
            reason: dto.reason,
            reasonDetails: dto.reasonDetails ?? null,
            resultCredentialId: credential._id,
            idempotencyKey,
            requestHash,
          },
        ],
        { session },
      );
      return { credential, history: event, replay: false };
    });

    if (result.replay) {
      this.recordReplay('revoke', result.credential.id);
    } else {
      this.publishChange(result.history, result.credential);
    }
    return this.toCredentialView(result.credential);
  }

  async supersede(
    credentialId: string,
    issuerId: string,
    idempotencyKey: string,
    dto: SupersedeMentorshipCredentialDto,
  ): Promise<CredentialView> {
    this.validateReason(dto.reason, dto.reasonDetails);
    this.validateCredentialDates(dto.issuedAt, dto.expiresAt);
    const requestHash = this.requestHash('supersede', {
      credentialId,
      replacement: this.credentialFields(dto),
      reason: dto.reason,
      reasonDetails: dto.reasonDetails ?? null,
    });
    await this.assertActiveIssuer(issuerId);

    const replay = await this.findReplay(issuerId, idempotencyKey, requestHash);
    if (replay) return this.replayCredential(replay);

    const replacementId = new Types.ObjectId();
    const result = await this.inTransaction(async (session) => {
      await this.assertActiveIssuer(issuerId, session);
      const replayInTransaction = await this.findReplay(
        issuerId,
        idempotencyKey,
        requestHash,
        session,
      );
      if (replayInTransaction) {
        const credential = await this.findCredentialById(
          replayInTransaction.resultCredentialId.toString(),
          session,
        );
        return { credential, history: replayInTransaction, replay: true };
      }

      const previous = await this.updateActiveCredential(
        credentialId,
        issuerId,
        {
          status: MentorshipCredentialStatus.SUPERSEDED,
          statusChangedAt: new Date(),
          supersededBy: replacementId,
        },
        session,
      );
      const [replacement] = await this.credentials.create(
        [
          {
            _id: replacementId,
            ...this.credentialFields(dto),
            issuerId,
            status: MentorshipCredentialStatus.ACTIVE,
            supersedes: previous._id,
            creationIdempotencyKey: idempotencyKey,
            creationRequestHash: requestHash,
          },
        ],
        { session },
      );
      const [event] = await this.history.create(
        [
          {
            credentialId: previous._id,
            issuerId,
            actorId: issuerId,
            action: MentorshipCredentialAction.SUPERSEDED,
            reason: dto.reason,
            reasonDetails: dto.reasonDetails ?? null,
            replacementCredentialId: replacementId,
            resultCredentialId: replacementId,
            idempotencyKey,
            requestHash,
          },
        ],
        { session },
      );
      return { credential: replacement, history: event, replay: false };
    });

    if (result.replay) {
      this.recordReplay('supersede', result.credential.id);
    } else {
      this.publishChange(result.history, result.credential);
    }
    return this.toCredentialView(result.credential);
  }

  async getOwnedCredential(credentialId: string, issuerId: string) {
    await this.assertActiveIssuer(issuerId);
    const credential = await this.findOwnedCredential(credentialId, issuerId);
    return this.toCredentialView(credential);
  }

  async getOwnedHistory(credentialId: string, issuerId: string) {
    await this.assertActiveIssuer(issuerId);
    await this.findOwnedCredential(credentialId, issuerId);
    const rows = await this.history
      .find({
        issuerId,
        $or: [
          { credentialId: new Types.ObjectId(credentialId) },
          { replacementCredentialId: new Types.ObjectId(credentialId) },
        ],
      })
      .sort({ createdAt: 1, _id: 1 })
      .exec();
    return rows.map((row) => this.toHistoryView(row));
  }

  async verify(credentialId: string) {
    const credential = await this.findCredentialById(credentialId);
    const events = await this.history
      .find({
        $or: [
          { credentialId: credential._id },
          { replacementCredentialId: credential._id },
        ],
      })
      .sort({ createdAt: 1, _id: 1 })
      .exec();
    return {
      credentialId: credential.id,
      status: credential.status,
      credentialType: credential.credentialType,
      title: credential.title,
      issuerId: credential.issuerId,
      issuedAt: credential.issuedAt.toISOString(),
      expiresAt: credential.expiresAt?.toISOString() ?? null,
      supersedes: credential.supersedes?.toString() ?? null,
      supersededBy: credential.supersededBy?.toString() ?? null,
      statusChangedAt: credential.statusChangedAt?.toISOString() ?? null,
      revocationReason: credential.revocationReason,
      history: events.map((row) => ({
        action: row.action,
        reason: row.reason,
        occurredAt: row.createdAt?.toISOString() ?? null,
        replacementCredentialId:
          row.replacementCredentialId?.toString() ?? null,
      })),
    };
  }

  private async updateActiveCredential(
    credentialId: string,
    issuerId: string,
    changes: Record<string, unknown>,
    session: ClientSession,
  ): Promise<MentorshipCredentialDocument> {
    if (!isValidObjectId(credentialId)) {
      throw this.credentialNotFound();
    }
    const updated = await this.credentials
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(credentialId),
          issuerId,
          status: MentorshipCredentialStatus.ACTIVE,
        },
        { $set: changes },
        { new: true, session },
      )
      .exec();
    if (updated) return updated;

    const owned = await this.credentials
      .findOne({ _id: new Types.ObjectId(credentialId), issuerId })
      .session(session)
      .exec();
    if (!owned) throw this.credentialNotFound();
    throw new ResourceConflictException(
      `Credential is already ${owned.status}; status changes are irreversible.`,
      ErrorCode.BIZ_MENTOR_CREDENTIAL_CONFLICT,
    );
  }

  private async findOwnedCredential(
    credentialId: string,
    issuerId: string,
  ): Promise<MentorshipCredentialDocument> {
    if (!isValidObjectId(credentialId)) throw this.credentialNotFound();
    const credential = await this.credentials
      .findOne({ _id: new Types.ObjectId(credentialId), issuerId })
      .exec();
    if (!credential) throw this.credentialNotFound();
    return credential;
  }

  private async findCredentialById(
    credentialId: string,
    session?: ClientSession,
  ): Promise<MentorshipCredentialDocument> {
    if (!isValidObjectId(credentialId)) throw this.credentialNotFound();
    let query = this.credentials.findById(new Types.ObjectId(credentialId));
    if (session) query = query.session(session);
    const credential = await query.exec();
    if (!credential) throw this.credentialNotFound();
    return credential;
  }

  private async assertActiveIssuer(
    issuerId: string,
    session?: ClientSession,
  ): Promise<void> {
    const active = session
      ? await this.issuers
          .findOneAndUpdate(
            { issuerId, active: true },
            { $inc: { authorizationVersion: 1 } },
            { new: true, session },
          )
          .exec()
      : await this.issuers.findOne({ issuerId, active: true }).exec();
    if (!active) {
      this.rejections.add(1, {
        operation: 'issuer_authorization',
        error_code: ErrorCode.AUTH_MENTOR_CREDENTIAL_ISSUER_REQUIRED,
      });
      throw new ForbiddenDomainException(
        'An active registered credential issuer is required.',
        ErrorCode.AUTH_MENTOR_CREDENTIAL_ISSUER_REQUIRED,
      );
    }
  }

  private async findReplay(
    issuerId: string,
    idempotencyKey: string,
    requestHash: string,
    session?: ClientSession,
  ): Promise<MentorshipCredentialHistoryDocument | null> {
    let query = this.history.findOne({ issuerId, idempotencyKey });
    if (session) query = query.session(session);
    const existing = await query.exec();
    if (!existing) return null;
    if (existing.requestHash !== requestHash) {
      this.rejections.add(1, {
        operation: existing.action,
        error_code: ErrorCode.BIZ_MENTOR_CREDENTIAL_IDEMPOTENCY_CONFLICT,
      });
      throw new ResourceConflictException(
        'X-Idempotency-Key was already used for a different credential change.',
        ErrorCode.BIZ_MENTOR_CREDENTIAL_IDEMPOTENCY_CONFLICT,
      );
    }
    return existing;
  }

  private async replayCredential(
    event: MentorshipCredentialHistoryDocument,
  ): Promise<CredentialView> {
    const credential = await this.findCredentialById(
      event.resultCredentialId.toString(),
    );
    this.recordReplay(event.action, credential.id);
    return this.toCredentialView(credential);
  }

  private async inTransaction<T>(
    work: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.connection.startSession();
    let result: T | undefined;
    try {
      await session.withTransaction(async () => {
        result = await work(session);
      });
      if (result === undefined) {
        throw new Error('Credential transaction completed without a result.');
      }
      return result;
    } finally {
      await session.endSession();
    }
  }

  private publishChange(
    event: MentorshipCredentialHistoryDocument,
    credential: MentorshipCredentialDocument,
  ): void {
    const status =
      event.action === MentorshipCredentialAction.SUPERSEDED
        ? MentorshipCredentialStatus.SUPERSEDED
        : credential.status;
    const payload = {
      eventId: event.id,
      credentialId: event.credentialId.toString(),
      status,
      action: event.action,
      issuerId: event.issuerId,
      replacementCredentialId:
        event.replacementCredentialId?.toString() ?? null,
      occurredAt: event.createdAt?.toISOString() ?? new Date().toISOString(),
    };
    this.transitions.add(1, {
      action: event.action,
      status,
    });
    this.logger.log({ event: 'mentorship.credential.status_changed', ...payload });
    try {
      this.events.emit(DomainEvents.MENTORSHIP_CREDENTIAL_STATUS_CHANGED, payload);
    } catch (error) {
      this.logger.error({
        event: 'mentorship.credential.status_event_failed',
        eventId: event.id,
        error: error instanceof Error ? error.message : 'Unknown listener error',
      });
    }
  }

  private recordReplay(operation: string, credentialId: string): void {
    this.replays.add(1, { operation });
    this.logger.log({
      event: 'mentorship.credential.idempotent_replay',
      operation,
      credentialId,
    });
  }

  private credentialFields(
    dto: CreateMentorshipCredentialDto,
  ): Record<string, unknown> {
    return {
      subjectId: dto.subjectId,
      credentialType: dto.credentialType.trim(),
      title: dto.title.trim(),
      description: dto.description?.trim() || null,
      externalCredentialId: dto.externalCredentialId?.trim() || null,
      issuedAt: dto.issuedAt,
      expiresAt: dto.expiresAt ?? null,
    };
  }

  private validateCredentialDates(issuedAt: Date, expiresAt?: Date): void {
    if (!(issuedAt instanceof Date) || Number.isNaN(issuedAt.getTime())) {
      throw new ValidationDomainException(
        'issuedAt must be a valid date.',
        ErrorCode.VAL_INVALID_FORMAT,
      );
    }
    if (issuedAt.getTime() > Date.now()) {
      throw new ValidationDomainException(
        'issuedAt cannot be in the future.',
        ErrorCode.VAL_INVALID_INPUT,
      );
    }
    if (
      expiresAt &&
      (!(expiresAt instanceof Date) ||
        Number.isNaN(expiresAt.getTime()) ||
        expiresAt.getTime() <= issuedAt.getTime())
    ) {
      throw new ValidationDomainException(
        'expiresAt must be later than issuedAt.',
        ErrorCode.VAL_INVALID_FORMAT,
      );
    }
  }

  private validateReason(
    reason: MentorshipCredentialReason,
    details?: string,
  ): void {
    if (reason === MentorshipCredentialReason.OTHER && !details?.trim()) {
      throw new ValidationDomainException(
        'reasonDetails is required when reason is "other".',
        ErrorCode.VAL_MENTOR_CREDENTIAL_REASON_REQUIRED,
      );
    }
    if (reason !== MentorshipCredentialReason.OTHER && details !== undefined) {
      throw new ValidationDomainException(
        'reasonDetails is only allowed when reason is "other".',
        ErrorCode.VAL_INVALID_INPUT,
      );
    }
  }

  private validateIssuerId(issuerId: string): void {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(issuerId)) {
      throw new ValidationDomainException(
        'issuerId must be 1-128 letters, digits, ".", "_", ":" or "-".',
        ErrorCode.VAL_INVALID_FORMAT,
      );
    }
  }

  private requestHash(operation: string, value: unknown): string {
    return createHash('sha256')
      .update(JSON.stringify([operation, value]))
      .digest('hex');
  }

  private issuerView(issuer: MentorshipCredentialIssuerDocument) {
    return {
      issuerId: issuer.issuerId,
      active: issuer.active,
      registeredBy: issuer.registeredBy,
      updatedBy: issuer.updatedBy,
      deactivatedAt: issuer.deactivatedAt?.toISOString() ?? null,
    };
  }

  private toCredentialView(
    credential: MentorshipCredentialDocument,
  ): CredentialView {
    return {
      id: credential.id,
      subjectId: credential.subjectId,
      issuerId: credential.issuerId,
      credentialType: credential.credentialType,
      title: credential.title,
      description: credential.description,
      externalCredentialId: credential.externalCredentialId,
      issuedAt: credential.issuedAt.toISOString(),
      expiresAt: credential.expiresAt?.toISOString() ?? null,
      status: credential.status,
      supersedes: credential.supersedes?.toString() ?? null,
      supersededBy: credential.supersededBy?.toString() ?? null,
      statusChangedAt: credential.statusChangedAt?.toISOString() ?? null,
      revocationReason: credential.revocationReason,
      revocationDetails: credential.revocationDetails,
    };
  }

  private toHistoryView(event: MentorshipCredentialHistoryDocument) {
    return {
      eventId: event.id,
      credentialId: event.credentialId.toString(),
      action: event.action,
      reason: event.reason,
      reasonDetails: event.reasonDetails,
      replacementCredentialId:
        event.replacementCredentialId?.toString() ?? null,
      actorId: event.actorId,
      occurredAt: event.createdAt?.toISOString() ?? null,
    };
  }

  private credentialNotFound(): ResourceNotFoundException {
    return new ResourceNotFoundException(
      'Credential not found.',
      ErrorCode.RES_MENTOR_CREDENTIAL_NOT_FOUND,
    );
  }

  private isDuplicateKey(error: unknown): boolean {
    return (error as { code?: number } | null)?.code === DUPLICATE_KEY;
  }
}
