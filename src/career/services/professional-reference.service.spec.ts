import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { AuditService } from '../../common/audit/audit.service';
import type { AuditContext } from '../../common/audit/audit-context';
import { CareerProfileDocument } from '../schemas/career-profile.schema';
import { EmployerProfileDocument } from '../../career-employer/schemas/employer-profile.schema';
import { MentorshipBlockDocument } from '../../mentorship/blocking/schemas/blocking.schema';
import { StudentDocument } from '../../student-auth/schemas/student.schema';
import { TutorDocument } from '../../tutor/schemas/tutor.schema';
import {
  ProfessionalReferenceChannel,
  ProfessionalReferenceDocument,
  ProfessionalReferencePurposeType,
  ProfessionalReferenceStatus,
} from '../schemas/professional-reference.schema';
import { CreateProfessionalReferenceDto } from '../dto/professional-reference.dto';
import { CareerReferenceCryptoService } from './career-reference-crypto.service';
import { CareerReferenceDeliveryService } from './career-reference-delivery.service';
import { ProfessionalReferenceService } from './professional-reference.service';

const CANDIDATE_ID = '64b64c7b6f3a5a52f7a8c111';
const REFEREE_ID = '64b64c7b6f3a5a52f7a8c222';
const REFERENCE_ID = '64b64c7b6f3a5a52f7a8c333';
const EMAIL = 'referee@example.test';
const AUDIT_CONTEXT: AuditContext = {
  actorId: CANDIDATE_ID,
  actorEmail: null,
  actorRole: 'student',
  requestId: 'career-reference-test',
  ip: null,
  userAgent: null,
};

function query<T>(value: T) {
  return {
    select: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

class FakeReferenceModel {
  static stored: Record<string, unknown> | null = null;
  static findOneAndUpdate = jest.fn();
  static findOne = jest.fn();
  static find = jest.fn();
  static updateOne = jest.fn();

  [key: string]: unknown;

  constructor(value: Record<string, unknown>) {
    Object.assign(this, value);
    this.id = REFERENCE_ID;
    this._id = REFERENCE_ID;
  }

  async save(): Promise<ProfessionalReferenceDocument> {
    if (FakeReferenceModel.stored) {
      throw Object.assign(new Error('duplicate'), { code: 11000 });
    }
    FakeReferenceModel.stored = this;
    return this as unknown as ProfessionalReferenceDocument;
  }
}

function createDto(
  overrides: Partial<CreateProfessionalReferenceDto> = {},
): CreateProfessionalReferenceDto {
  return {
    purposeType: ProfessionalReferencePurposeType.CAREER,
    disclosurePurpose: 'Please speak to my collaboration and delivery skills.',
    requestedClaims: ['Collaboration', 'Delivery'],
    channel: ProfessionalReferenceChannel.EMAIL,
    contact: EMAIL,
    consent: true,
    ...overrides,
  };
}

function buildService(options?: {
  blocked?: boolean;
  employerResult?: object | null;
  deliver?: jest.Mock;
  externalReferee?: boolean;
  selfReferee?: boolean;
}) {
  const profileModel = {
    findOne: jest.fn(() => query({ _id: CANDIDATE_ID })),
  };
  const employerModel = {
    findOne: jest.fn(() => query(options?.employerResult ?? null)),
  };
  const blockModel = {
    exists: jest.fn(() => query(options?.blocked ? { _id: 'block' } : null)),
  };
  const studentModel = {
    exists: jest.fn(() => query({ _id: REFEREE_ID })),
    find: jest.fn(() =>
      query(
        options?.externalReferee
          ? []
          : [
              {
                id: options?.selfReferee ? CANDIDATE_ID : REFEREE_ID,
                emailVerified: true,
                lockedUntil: null,
              },
            ],
      ),
    ),
  };
  const tutorModel = {
    exists: jest.fn(() => query(null)),
    find: jest.fn(() => query([])),
  };
  const audit = { record: jest.fn().mockResolvedValue(null) };
  const encryptionKey = Buffer.alloc(32, 4).toString('base64');
  const config = {
    get: (name: string) =>
      name === 'careerReference.encryptionKey'
        ? encryptionKey
        : name === 'careerReference.intentSecret'
          ? 'professional-reference-intent-secret-long-enough'
          : undefined,
  } as unknown as ConfigService;
  const crypto = new CareerReferenceCryptoService(config);
  const delivery = {
    supports: jest.fn().mockReturnValue(true),
    deliver: options?.deliver ?? jest.fn().mockResolvedValue(undefined),
  };
  const service = new ProfessionalReferenceService(
    FakeReferenceModel as unknown as Model<ProfessionalReferenceDocument>,
    profileModel as unknown as Model<CareerProfileDocument>,
    employerModel as unknown as Model<EmployerProfileDocument>,
    blockModel as unknown as Model<MentorshipBlockDocument>,
    studentModel as unknown as Model<StudentDocument>,
    tutorModel as unknown as Model<TutorDocument>,
    audit as unknown as AuditService,
    crypto,
    delivery as unknown as CareerReferenceDeliveryService,
  );
  return {
    service,
    audit,
    blockModel,
    employerModel,
    delivery,
    crypto,
  };
}

describe('ProfessionalReferenceService', () => {
  beforeEach(() => {
    FakeReferenceModel.stored = null;
    FakeReferenceModel.findOneAndUpdate.mockReset().mockImplementation(() => query(null));
    FakeReferenceModel.findOne.mockReset().mockImplementation(
      (filter: Record<string, unknown>) => {
        const stored = FakeReferenceModel.stored;
        const matches =
          stored &&
          Object.entries(filter).every(([key, value]) => {
            if (
              key === 'expiresAt' &&
              value &&
              typeof value === 'object' &&
              '$gt' in value
            ) {
              return (
                stored.expiresAt instanceof Date &&
                stored.expiresAt > (value as { $gt: Date }).$gt
              );
            }
            return stored[key] === value;
          });
        return query(
          matches
            ? (stored as ProfessionalReferenceDocument)
            : null,
        );
      },
    );
    FakeReferenceModel.find.mockReset().mockImplementation(() => query([]));
    FakeReferenceModel.updateOne.mockReset().mockImplementation(() => query({ modifiedCount: 1 }));
  });

  it('creates only once for concurrent identical retries and never returns contact', async () => {
    const { service, audit, crypto } = buildService();
    const input = createDto();
    const actor = { userId: CANDIDATE_ID, role: 'student' };
    const [first, retry] = await Promise.all([
      service.create(input, actor, AUDIT_CONTEXT),
      service.create(input, actor, AUDIT_CONTEXT),
    ]);

    expect(first.id).toBe(REFERENCE_ID);
    expect(retry.id).toBe(first.id);
    expect(first).not.toHaveProperty('encryptedContact');
    expect(JSON.stringify(first)).not.toContain(EMAIL);
    expect(FakeReferenceModel.stored?.encryptedContact).not.toBe(EMAIL);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(audit.record.mock.calls[0])).not.toContain(EMAIL);
    const disclosure = await service.inspectIntent(
      crypto.createIntent(
        REFERENCE_ID,
        crypto.recipientFingerprint(EMAIL),
        first.expiresAt,
      ),
    );
    expect(disclosure.disclosurePurpose).toBe(input.disclosurePurpose);
    expect(disclosure.requestedClaims).toEqual(input.requestedClaims);
    await expect(
      service.inspectIntent(
        crypto.createIntent(
          REFERENCE_ID,
          crypto.recipientFingerprint('different@example.test'),
          first.expiresAt,
        ),
      ),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.create(
        createDto({ requestedClaims: ['A different claim'] }),
        actor,
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow(ConflictException);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('rejects a blocked referee without exposing which party blocked the other', async () => {
    const { service } = buildService({ blocked: true });

    await expect(
      service.create(
        createDto(),
        { userId: CANDIDATE_ID, role: 'student' },
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow(new ConflictException('Reference request is not available'));
    expect(FakeReferenceModel.stored).toBeNull();
  });

  it('allows an external email referee without requiring a platform account', async () => {
    const { service } = buildService({ externalReferee: true });

    await expect(
      service.create(
        createDto(),
        { userId: CANDIDATE_ID, role: 'student' },
        AUDIT_CONTEXT,
      ),
    ).resolves.toMatchObject({ status: ProfessionalReferenceStatus.PENDING });
  });

  it('rejects a matching candidate account as the referee', async () => {
    const { service } = buildService({ selfReferee: true });

    await expect(
      service.create(
        createDto(),
        { userId: CANDIDATE_ID, role: 'student' },
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow(ConflictException);
    expect(FakeReferenceModel.stored).toBeNull();
  });

  it('rejects an opportunity that does not belong to the supplied active employer tenant', async () => {
    const { service, employerModel } = buildService();
    const input = createDto({
      purposeType: ProfessionalReferencePurposeType.OPPORTUNITY,
      employerOrganizationId: '64b64c7b6f3a5a52f7a8c444',
      opportunityId: '64b64c7b6f3a5a52f7a8c555',
    });

    await expect(
      service.create(
        input,
        { userId: CANDIDATE_ID, role: 'student' },
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(employerModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: input.employerOrganizationId,
        activeOpportunityIds: input.opportunityId,
      }),
    );
    expect(FakeReferenceModel.stored).toBeNull();
  });

  it('fails closed for missing consent and non-candidate roles', async () => {
    const { service } = buildService();
    await expect(
      service.create(
        createDto({ consent: false }),
        { userId: CANDIDATE_ID, role: 'student' },
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(
        createDto(),
        { userId: REFEREE_ID, role: 'recruiter' },
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow();
    expect(FakeReferenceModel.stored).toBeNull();
  });

  it('lets only the candidate cancel and makes repeated cancellation harmless', async () => {
    const pending = {
      id: REFERENCE_ID,
      _id: REFERENCE_ID,
      candidateId: CANDIDATE_ID,
      recipientFingerprint: buildService().crypto.recipientFingerprint(EMAIL),
      purposeType: ProfessionalReferencePurposeType.CAREER,
      disclosurePurpose: 'Exact purpose',
      requestedClaims: ['Collaboration'],
      employerOrganizationId: null,
      opportunityId: null,
      channel: ProfessionalReferenceChannel.EMAIL,
      status: ProfessionalReferenceStatus.PENDING,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      candidateConsentAt: new Date(),
      respondedAt: null,
      initialDeliveryAt: null,
      remindersSent: 0,
      consentVersion: 'career-reference-request-v1',
    };
    FakeReferenceModel.stored = pending;
    const cancelled = {
      ...pending,
      status: ProfessionalReferenceStatus.CANCELLED,
    };
    FakeReferenceModel.findOneAndUpdate.mockImplementationOnce(() => {
      FakeReferenceModel.stored = cancelled;
      return query(cancelled);
    });
    const { service, audit } = buildService();

    await expect(
      service.cancel(
        REFERENCE_ID,
        { userId: REFEREE_ID, role: 'student' },
        AUDIT_CONTEXT,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(FakeReferenceModel.findOneAndUpdate).not.toHaveBeenCalled();

    const result = await service.cancel(
      REFERENCE_ID,
      { userId: CANDIDATE_ID, role: 'student' },
      AUDIT_CONTEXT,
    );
    expect(result.status).toBe(ProfessionalReferenceStatus.CANCELLED);
    expect(
      (
        await service.cancel(
          REFERENCE_ID,
          { userId: CANDIDATE_ID, role: 'student' },
          AUDIT_CONTEXT,
        )
      ).status,
    ).toBe(ProfessionalReferenceStatus.CANCELLED);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('retries failed delivery with the same opaque delivery key and safe error code', async () => {
    const crypto = buildService().crypto;
    const encryptedContact = crypto.encryptContact(EMAIL);
    const dueRequest = {
      id: REFERENCE_ID,
      _id: REFERENCE_ID,
      recipientFingerprint: crypto.recipientFingerprint(EMAIL),
      encryptedContact,
      channel: ProfessionalReferenceChannel.EMAIL,
      disclosurePurpose: 'The exact disclosed purpose',
      requestedClaims: ['Collaboration'],
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      remindersSent: 0,
      deliveryAttempts: 0,
    } as unknown as ProfessionalReferenceDocument;
    FakeReferenceModel.findOneAndUpdate
      .mockImplementationOnce(() => query(dueRequest))
      .mockImplementation(() => query(null));
    const providerError = new Error(`SMTP failed for ${EMAIL}`);
    const { service, delivery } = buildService({
      deliver: jest.fn().mockRejectedValue(providerError),
    });

    const result = await service.runLifecycleJobs();

    expect(result.failed).toBe(1);
    expect(delivery.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryKey: `career-reference:${REFERENCE_ID}:initial`,
      }),
    );
    expect(FakeReferenceModel.updateOne).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          lastDeliveryErrorCode: 'DELIVERY_FAILED',
        }),
      }),
    );
    expect(JSON.stringify(FakeReferenceModel.updateOne.mock.calls)).not.toContain(EMAIL);
  });

  it('sends bounded reminders with deterministic per-reminder keys', async () => {
    const crypto = buildService().crypto;
    const dueReminder = {
      id: REFERENCE_ID,
      _id: REFERENCE_ID,
      recipientFingerprint: crypto.recipientFingerprint(EMAIL),
      encryptedContact: crypto.encryptContact(EMAIL),
      channel: ProfessionalReferenceChannel.EMAIL,
      disclosurePurpose: 'The exact disclosed purpose',
      requestedClaims: ['Collaboration'],
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      initialDeliveryAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      remindersSent: 0,
      deliveryAttempts: 0,
    } as unknown as ProfessionalReferenceDocument;
    FakeReferenceModel.findOneAndUpdate
      .mockImplementationOnce(() => query(null))
      .mockImplementationOnce(() => query(dueReminder))
      .mockImplementation(() => query(null));
    const { service, delivery } = buildService();

    const result = await service.runLifecycleJobs();

    expect(result.delivered).toBe(1);
    expect(delivery.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        reminder: true,
        deliveryKey: `career-reference:${REFERENCE_ID}:reminder:1`,
      }),
    );
    expect(FakeReferenceModel.updateOne).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({ remindersSent: 1 }),
      }),
    );
  });

  it('expires due requests atomically and erases their contact ciphertext', async () => {
    const nowExpired = {
      id: REFERENCE_ID,
      _id: REFERENCE_ID,
      status: ProfessionalReferenceStatus.PENDING,
    };
    const updated = {
      ...nowExpired,
      status: ProfessionalReferenceStatus.EXPIRED,
    };
    FakeReferenceModel.find.mockReturnValue(query([nowExpired]));
    FakeReferenceModel.findOneAndUpdate.mockImplementationOnce(() => query(updated));
    const { service, audit } = buildService();

    const result = await service.runLifecycleJobs();

    expect(result.expired).toBe(1);
    expect(FakeReferenceModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: REFERENCE_ID,
        status: ProfessionalReferenceStatus.PENDING,
      }),
      expect.objectContaining({
        $unset: expect.objectContaining({ encryptedContact: 1 }),
      }),
      expect.objectContaining({ new: true }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'career_reference.expired',
      }),
    );
  });
});
