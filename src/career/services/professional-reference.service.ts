import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Model } from 'mongoose';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { systemAuditContext } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { AuditService } from '../../common/audit/audit.service';
import { authorizeCareerAction, mapPlatformRoleToCareerRole } from '../access/career-access';
import {
  CreateProfessionalReferenceDto,
  ReferenceContactValidation,
} from '../dto/professional-reference.dto';
import {
  ProfessionalReference,
  ProfessionalReferenceChannel,
  ProfessionalReferenceDocument,
  ProfessionalReferencePurposeType,
  ProfessionalReferenceStatus,
} from '../schemas/professional-reference.schema';
import {
  CareerProfile,
  CareerProfileStatus,
  CareerProfileType,
} from '../schemas/career-profile.schema';
import type { CareerProfileDocument } from '../schemas/career-profile.schema';
import {
  EmployerProfile,
  EmployerProfileStatus,
} from '../../career-employer/schemas/employer-profile.schema';
import type { EmployerProfileDocument } from '../../career-employer/schemas/employer-profile.schema';
import { MentorshipBlock } from '../../mentorship/blocking/schemas/blocking.schema';
import type { MentorshipBlockDocument } from '../../mentorship/blocking/schemas/blocking.schema';
import { Student } from '../../student-auth/schemas/student.schema';
import type { StudentDocument } from '../../student-auth/schemas/student.schema';
import { Tutor } from '../../tutor/schemas/tutor.schema';
import type { TutorDocument } from '../../tutor/schemas/tutor.schema';
import { CareerReferenceCryptoService } from './career-reference-crypto.service';
import {
  CareerReferenceDeliveryService,
  ReferenceDeliveryMessage,
} from './career-reference-delivery.service';

const CONSENT_VERSION = 'career-reference-request-v1';
const MAX_ACTIVE_DELIVERY_BATCH = 50;
const MAX_REMINDERS = 2;
const REMINDER_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_DELIVERY_RETRY_MS = 6 * 60 * 60 * 1000;
const REFERENCE_AUDIT_FIELDS = [
  'status',
  'purposeType',
  'consentVersion',
  'expiresAt',
] as const;

export interface ReferenceActor {
  userId: string;
  role?: string;
}

export interface SafeProfessionalReference {
  id: string;
  status: ProfessionalReferenceStatus;
  purposeType: ProfessionalReferencePurposeType;
  disclosurePurpose: string;
  requestedClaims: string[];
  employerOrganizationId: string | null;
  opportunityId: string | null;
  channel: ProfessionalReferenceChannel;
  expiresAt: Date;
  candidateConsentAt: Date;
  respondedAt: Date | null;
  initialDeliveryAt: Date | null;
  remindersSent: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface RefereeDisclosure {
  purposeType: ProfessionalReferencePurposeType;
  disclosurePurpose: string;
  requestedClaims: string[];
  expiresAt: Date;
}

@Injectable()
export class ProfessionalReferenceService {
  private readonly logger = new Logger(ProfessionalReferenceService.name);
  private jobRunning = false;

  constructor(
    @InjectModel(ProfessionalReference.name)
    private readonly referenceModel: Model<ProfessionalReferenceDocument>,
    @InjectModel(CareerProfile.name)
    private readonly profileModel: Model<CareerProfileDocument>,
    @InjectModel(EmployerProfile.name)
    private readonly employerModel: Model<EmployerProfileDocument>,
    @InjectModel(MentorshipBlock.name)
    private readonly blockModel: Model<MentorshipBlockDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @InjectModel(Tutor.name)
    private readonly tutorModel: Model<TutorDocument>,
    private readonly audit: AuditService,
    private readonly crypto: CareerReferenceCryptoService,
    private readonly delivery: CareerReferenceDeliveryService,
  ) {}

  async create(
    dto: CreateProfessionalReferenceDto,
    actor: ReferenceActor,
    auditContext: AuditContext,
  ): Promise<SafeProfessionalReference> {
    this.assertCandidatePermission(actor, actor.userId);
    if (!dto.consent) {
      throw new BadRequestException('Explicit candidate consent is required');
    }
    if (!ReferenceContactValidation.isValid(dto.channel, dto.contact)) {
      throw new BadRequestException('Contact does not match the selected channel');
    }
    if (!this.delivery.supports(dto.channel)) {
      throw new ServiceUnavailableException(
        {
          message: 'This reference delivery channel is not configured',
          errorCode: 'CAREER_REFERENCE_CHANNEL_PROVIDER_UNAVAILABLE',
        },
      );
    }
    await this.assertEligibleCandidate(actor);
    this.assertPurposeScope(dto);
    await this.assertOpportunityScope(dto);
    const now = new Date();
    const expiresAt = dto.expiresAt
      ? new Date(dto.expiresAt)
      : new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    if (
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= now.getTime() ||
      expiresAt.getTime() > now.getTime() + 30 * 24 * 60 * 60 * 1000
    ) {
      throw new BadRequestException('Expiry must be within the next 30 days');
    }

    const contact =
      dto.channel === ProfessionalReferenceChannel.EMAIL
        ? dto.contact.trim().toLowerCase()
        : dto.contact.trim();
    const recipientFingerprint = this.crypto.recipientFingerprint(contact);
    const refereeAccountIds = await this.findRefereeAccountIds(contact);
    if (refereeAccountIds.includes(actor.userId)) {
      throw new ConflictException('Reference request is not available');
    }
    if (!dto.disclosurePurpose.trim() || dto.requestedClaims.some((claim) => !claim.trim())) {
      throw new BadRequestException('Disclosure purpose and claims must not be blank');
    }
    const blocked =
      refereeAccountIds.length > 0 &&
      (await this.blockModel.exists({
        $or: refereeAccountIds.flatMap((refereeId) => [
          { blockerId: actor.userId, blockedId: refereeId },
          { blockerId: refereeId, blockedId: actor.userId },
        ]),
      }));
    if (blocked) {
      throw new ConflictException('Reference request is not available');
    }
    const scope = [
      recipientFingerprint,
      dto.purposeType,
      dto.opportunityId ?? dto.disclosurePurpose,
    ].join(':');
    const activeDedupeKey = this.crypto.activeDedupeKey(actor.userId, scope);
    const requestFingerprint = this.crypto.requestFingerprint({
      recipientFingerprint,
      purposeType: dto.purposeType,
      disclosurePurpose: dto.disclosurePurpose,
      requestedClaims: dto.requestedClaims,
      employerOrganizationId: dto.employerOrganizationId ?? null,
      opportunityId: dto.opportunityId ?? null,
      channel: dto.channel,
      contact,
      expiresAt: dto.expiresAt ? expiresAt.toISOString() : null,
    });

    const alreadyExpired = await this.referenceModel
      .findOneAndUpdate(
        {
          activeDedupeKey,
          status: {
            $in: [
              ProfessionalReferenceStatus.PENDING,
              ProfessionalReferenceStatus.ACCEPTED,
            ],
          },
          expiresAt: { $lte: now },
        },
        {
          $set: { status: ProfessionalReferenceStatus.EXPIRED },
          $unset: { activeDedupeKey: 1, encryptedContact: 1 },
        },
        { new: false },
      )
      .exec();
    if (alreadyExpired) {
      await this.audit.record({
        action: AuditAction.CAREER_REFERENCE_EXPIRED,
        context: systemAuditContext(),
        target: {
          type: 'career_professional_reference',
          id: alreadyExpired.id,
        },
        before: { status: alreadyExpired.status },
        after: { status: ProfessionalReferenceStatus.EXPIRED },
      });
    }

    let doc: ProfessionalReferenceDocument;
    try {
      doc = await new this.referenceModel({
        candidateId: actor.userId,
        recipientFingerprint,
        employerOrganizationId: dto.employerOrganizationId ?? null,
        opportunityId: dto.opportunityId ?? null,
        purposeType: dto.purposeType,
        disclosurePurpose: dto.disclosurePurpose,
        requestedClaims: dto.requestedClaims,
        channel: dto.channel,
        encryptedContact: this.crypto.encryptContact(contact),
        activeDedupeKey,
        requestFingerprint,
        consentVersion: CONSENT_VERSION,
        candidateConsentAt: now,
        status: ProfessionalReferenceStatus.PENDING,
        expiresAt,
        nextDeliveryAt: now,
      }).save();
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const existing = await this.referenceModel
        .findOne({ activeDedupeKey })
        .select('+requestFingerprint')
        .exec();
      if (!existing) throw error;
      if (existing.requestFingerprint !== requestFingerprint) {
        throw new ConflictException(
          'A different active reference request already exists for this referee and purpose',
        );
      }
      return this.toSafeView(existing);
    }

    if (doc.requestFingerprint !== requestFingerprint) {
      throw new ConflictException(
        'A different active reference request already exists for this referee and purpose',
      );
    }
    await this.audit.record({
      action: AuditAction.CAREER_REFERENCE_REQUESTED,
      context: auditContext,
      target: { type: 'career_professional_reference', id: doc.id },
      before: null,
      after: this.auditSnapshot(doc),
    });
    return this.toSafeView(doc);
  }

  async listMine(actor: ReferenceActor): Promise<SafeProfessionalReference[]> {
    this.assertCandidatePermission(actor, actor.userId);
    const docs = await this.referenceModel
      .find({ candidateId: actor.userId })
      .sort({ createdAt: -1 })
      .exec();
    return docs.map((doc) => this.toSafeView(doc));
  }

  async findMine(id: string, actor: ReferenceActor): Promise<SafeProfessionalReference> {
    this.assertCandidatePermission(actor, actor.userId);
    const doc = await this.referenceModel
      .findOne({ _id: id, candidateId: actor.userId })
      .exec();
    if (!doc) throw new NotFoundException('Reference request not found');
    return this.toSafeView(doc);
  }

  async cancel(
    id: string,
    actor: ReferenceActor,
    auditContext: AuditContext,
  ): Promise<SafeProfessionalReference> {
    this.assertCandidatePermission(actor, actor.userId);
    const doc = await this.referenceModel
      .findOne({ _id: id, candidateId: actor.userId })
      .exec();
    if (!doc) throw new NotFoundException('Reference request not found');
    if (doc.status === ProfessionalReferenceStatus.CANCELLED) {
      return this.toSafeView(doc);
    }
    if (
      doc.status !== ProfessionalReferenceStatus.PENDING &&
      doc.status !== ProfessionalReferenceStatus.ACCEPTED
    ) {
      throw new ConflictException('Reference request can no longer be cancelled');
    }
    const updated = await this.referenceModel
      .findOneAndUpdate(
        {
          _id: id,
          candidateId: actor.userId,
          status: doc.status,
        },
        {
          $set: { status: ProfessionalReferenceStatus.CANCELLED },
          $unset: { activeDedupeKey: 1, encryptedContact: 1 },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new ConflictException('Reference request changed concurrently');
    }
    await this.audit.record({
      action: AuditAction.CAREER_REFERENCE_CANCELLED,
      context: auditContext,
      target: { type: 'career_professional_reference', id },
      before: this.auditSnapshot(doc),
      after: this.auditSnapshot(updated),
    });
    return this.toSafeView(updated);
  }

  /**
   * CAREER-136 remedy: cancel a reference by dispute decision. Idempotent;
   * returns false when the request had already ended some other way.
   */
  async cancelForDispute(
    id: string,
    auditContext: AuditContext,
  ): Promise<boolean> {
    const before = await this.referenceModel
      .findOneAndUpdate(
        {
          _id: id,
          status: {
            $in: [
              ProfessionalReferenceStatus.PENDING,
              ProfessionalReferenceStatus.ACCEPTED,
            ],
          },
        },
        {
          $set: { status: ProfessionalReferenceStatus.CANCELLED },
          $unset: { activeDedupeKey: 1, encryptedContact: 1 },
        },
        { returnDocument: 'before' },
      )
      .exec();
    if (!before) {
      return Boolean(
        await this.referenceModel
          .exists({ _id: id, status: ProfessionalReferenceStatus.CANCELLED })
          .exec(),
      );
    }
    await this.audit.record({
      action: AuditAction.CAREER_REFERENCE_CANCELLED,
      context: auditContext,
      target: { type: 'career_professional_reference', id },
      before: { status: before.status },
      after: { status: ProfessionalReferenceStatus.CANCELLED },
      reason: 'career_dispute',
    });
    return true;
  }

  async inspectIntent(intent: string): Promise<RefereeDisclosure> {
    const verified = this.crypto.verifyIntent(intent);
    if (!verified) throw this.unavailableIntent();
    return this.disclosureForIntent(
      verified.referenceId,
      verified.refereeIdentity,
    );
  }

  async respondToIntent(
    intent: string,
    decision: ProfessionalReferenceStatus.ACCEPTED | ProfessionalReferenceStatus.DECLINED,
  ): Promise<{ status: ProfessionalReferenceStatus }> {
    const verified = this.crypto.verifyIntent(intent);
    if (!verified) throw this.unavailableIntent();
    const now = new Date();
    const doc = await this.referenceModel
      .findOneAndUpdate(
        {
          _id: verified.referenceId,
          recipientFingerprint: verified.refereeIdentity,
          status: ProfessionalReferenceStatus.PENDING,
          expiresAt: { $gt: now },
        },
        {
          $set: { status: decision, respondedAt: now },
          $unset: {
            encryptedContact: 1,
            ...(decision === ProfessionalReferenceStatus.DECLINED
              ? { activeDedupeKey: 1 }
              : {}),
          },
        },
        { new: true },
      )
      .exec();
    if (!doc) {
      const current = await this.referenceModel
        .findOne({
          _id: verified.referenceId,
          recipientFingerprint: verified.refereeIdentity,
        })
        .select('status')
        .exec();
      if (current?.status === decision) return { status: current.status };
      throw this.unavailableIntent();
    }
    await this.audit.record({
      action: AuditAction.CAREER_REFERENCE_RESPONDED,
      context: systemAuditContext('career-reference-intent', 'external-referee'),
      target: { type: 'career_professional_reference', id: doc.id },
      before: { status: ProfessionalReferenceStatus.PENDING },
      after: { status: decision, respondedAt: now },
    });
    return { status: doc.status };
  }

  @Cron(CronExpression.EVERY_MINUTE, {
    name: 'career-professional-reference-lifecycle',
  })
  async runLifecycleJobs(): Promise<{
    expired: number;
    delivered: number;
    failed: number;
  }> {
    if (this.jobRunning) return { expired: 0, delivered: 0, failed: 0 };
    this.jobRunning = true;
    try {
      const expired = await this.expireDueRequests();
      const dispatch = await this.dispatchDueMessages();
      return { expired, ...dispatch };
    } finally {
      this.jobRunning = false;
    }
  }

  private async assertEligibleCandidate(actor: ReferenceActor): Promise<void> {
    const careerRole = mapPlatformRoleToCareerRole(actor.role);
    const profileType =
      careerRole === 'student'
        ? CareerProfileType.CANDIDATE
        : careerRole === 'alumni'
          ? CareerProfileType.ALUMNI
          : null;
    if (!profileType) {
      throw new ForbiddenException('Only candidates and alumni can request references');
    }
    const account = await this.studentModel
      .exists({
        _id: actor.userId,
        emailVerified: true,
        $or: [{ lockedUntil: null }, { lockedUntil: { $lte: new Date() } }],
      })
      .exec();
    if (!account) {
      throw new ForbiddenException('An active verified account is required');
    }
    const profile = await this.profileModel
      .findOne({
        userId: actor.userId,
        profileType,
        organizationId: null,
        status: CareerProfileStatus.ACTIVE,
      })
      .select('_id')
      .exec();
    if (!profile) {
      throw new ForbiddenException('An active personal career profile is required');
    }
  }

  private assertCandidatePermission(actor: ReferenceActor, ownerId: string): void {
    const decision = authorizeCareerAction({
      role: mapPlatformRoleToCareerRole(actor?.role),
      permission: 'reference:request',
      actorId: actor?.userId,
      ownerId,
    });
    if (!decision.allowed) {
      throw new ForbiddenException({
        message: 'Career reference permission denied',
        errorCode: decision.code,
      });
    }
  }

  private assertPurposeScope(dto: CreateProfessionalReferenceDto): void {
    const opportunitySpecific =
      dto.purposeType === ProfessionalReferencePurposeType.OPPORTUNITY;
    if (
      opportunitySpecific
        ? !dto.opportunityId || !dto.employerOrganizationId
        : Boolean(dto.opportunityId || dto.employerOrganizationId)
    ) {
      throw new BadRequestException(
        'Opportunity-specific requests require both employerOrganizationId and opportunityId; reusable requests require neither',
      );
    }
  }

  private async assertOpportunityScope(
    dto: CreateProfessionalReferenceDto,
  ): Promise<void> {
    if (dto.purposeType !== ProfessionalReferencePurposeType.OPPORTUNITY) return;
    const employer = await this.employerModel
      .findOne({
        organizationId: dto.employerOrganizationId,
        status: EmployerProfileStatus.ACTIVE,
        activeOpportunityIds: dto.opportunityId,
      })
      .select('_id')
      .exec();
    if (!employer) {
      throw new NotFoundException('Opportunity is not available for reference requests');
    }
  }

  private async findRefereeAccountIds(email: string): Promise<string[]> {
    const [students, tutors] = await Promise.all([
      this.studentModel
        .find({ email })
        .select('_id emailVerified lockedUntil')
        .exec(),
      this.tutorModel
        .find({ email })
        .select('_id emailVerified accountStatus')
        .exec(),
    ]);
    const now = new Date();
    const studentIds = students.map((student) => {
      if (
        !student.emailVerified ||
        (student.lockedUntil && student.lockedUntil > now)
      ) {
        return null;
      }
      return student.id;
    });
    const tutorIds = tutors.map((tutor) => {
      if (!tutor.emailVerified || tutor.accountStatus !== 'active') return null;
      return tutor.id;
    });
    if ([...studentIds, ...tutorIds].some((id) => id === null)) {
      throw new ConflictException('Reference request is not available');
    }
    return [...studentIds, ...tutorIds].filter(
      (id): id is string => id !== null,
    );
  }

  private async disclosureForIntent(
    referenceId: string,
    recipientFingerprint: string,
  ): Promise<RefereeDisclosure> {
    const doc = await this.referenceModel
      .findOne({
        _id: referenceId,
        recipientFingerprint,
        status: ProfessionalReferenceStatus.PENDING,
        expiresAt: { $gt: new Date() },
      })
      .select('purposeType disclosurePurpose requestedClaims expiresAt')
      .exec();
    if (!doc) throw this.unavailableIntent();
    return {
      purposeType: doc.purposeType,
      disclosurePurpose: doc.disclosurePurpose,
      requestedClaims: doc.requestedClaims,
      expiresAt: doc.expiresAt,
    };
  }

  private async expireDueRequests(): Promise<number> {
    const now = new Date();
    const due = await this.referenceModel
      .find({
        status: {
          $in: [
            ProfessionalReferenceStatus.PENDING,
            ProfessionalReferenceStatus.ACCEPTED,
          ],
        },
        expiresAt: { $lte: now },
      })
      .select('_id status')
      .limit(MAX_ACTIVE_DELIVERY_BATCH)
      .exec();
    let expired = 0;
    for (const doc of due) {
      const updated = await this.referenceModel
        .findOneAndUpdate(
          {
            _id: doc._id,
            status: doc.status,
            expiresAt: { $lte: now },
          },
          {
            $set: { status: ProfessionalReferenceStatus.EXPIRED },
            $unset: {
              activeDedupeKey: 1,
              deliveryLeaseUntil: 1,
              encryptedContact: 1,
            },
          },
          { new: true },
        )
        .exec();
      if (!updated) continue;
      expired++;
      await this.audit.record({
        action: AuditAction.CAREER_REFERENCE_EXPIRED,
        context: systemAuditContext(),
        target: { type: 'career_professional_reference', id: updated.id },
        before: { status: doc.status },
        after: { status: ProfessionalReferenceStatus.EXPIRED },
      });
    }
    return expired;
  }

  private async dispatchDueMessages(): Promise<{
    delivered: number;
    failed: number;
  }> {
    let delivered = 0;
    let failed = 0;
    const now = new Date();
    for (let count = 0; count < MAX_ACTIVE_DELIVERY_BATCH; count++) {
      const doc = await this.claimDueMessage(now, false);
      if (!doc) break;
      try {
        await this.sendMessage(doc, false);
        delivered++;
      } catch {
        failed++;
        await this.scheduleRetry(doc, false);
        this.logger.warn(
          `Career reference delivery failed referenceId=${doc.id} code=DELIVERY_FAILED`,
        );
      }
    }
    for (let count = 0; count < MAX_ACTIVE_DELIVERY_BATCH; count++) {
      const doc = await this.claimDueMessage(new Date(), true);
      if (!doc) break;
      try {
        await this.sendMessage(doc, true);
        delivered++;
      } catch {
        failed++;
        await this.scheduleRetry(doc, true);
        this.logger.warn(
          `Career reference reminder failed referenceId=${doc.id} code=DELIVERY_FAILED`,
        );
      }
    }
    return { delivered, failed };
  }

  private claimDueMessage(
    now: Date,
    reminder: boolean,
  ): Promise<ProfessionalReferenceDocument | null> {
    const dueAt = reminder ? 'nextReminderAt' : 'nextDeliveryAt';
    const initialDeliveryFilter = reminder
      ? { initialDeliveryAt: { $ne: null }, remindersSent: { $lt: MAX_REMINDERS } }
      : { initialDeliveryAt: null };
    return this.referenceModel
      .findOneAndUpdate(
        {
          status: ProfessionalReferenceStatus.PENDING,
          expiresAt: { $gt: now },
          [dueAt]: { $lte: now },
          ...initialDeliveryFilter,
          $or: [
            { deliveryLeaseUntil: null },
            { deliveryLeaseUntil: { $lte: now } },
          ],
        },
        {
          $set: { deliveryLeaseUntil: new Date(now.getTime() + 60_000) },
        },
        { new: true, sort: { [dueAt]: 1 } },
      )
      .select('+encryptedContact')
      .exec();
  }

  private async sendMessage(
    doc: ProfessionalReferenceDocument,
    reminder: boolean,
  ): Promise<void> {
    const reminderNumber = doc.remindersSent + 1;
    const deliveryKey = reminder
      ? `career-reference:${doc.id}:reminder:${reminderNumber}`
      : `career-reference:${doc.id}:initial`;
    const message: ReferenceDeliveryMessage = {
      contact: this.crypto.decryptContact(doc.encryptedContact),
      channel: doc.channel,
      purpose: doc.disclosurePurpose,
      claims: doc.requestedClaims,
      intent: this.crypto.createIntent(
        doc.id,
        doc.recipientFingerprint,
        doc.expiresAt,
      ),
      expiresAt: doc.expiresAt,
      deliveryKey,
      reminder,
    };
    await this.delivery.deliver(message);
    const now = new Date();
    await this.referenceModel
      .updateOne(
        { _id: doc._id, status: ProfessionalReferenceStatus.PENDING },
        {
          $set: {
            ...(reminder
              ? {
                  remindersSent: reminderNumber,
                  nextReminderAt:
                    reminderNumber < MAX_REMINDERS
                      ? new Date(now.getTime() + REMINDER_INTERVAL_MS)
                      : null,
                }
              : {
                  initialDeliveryAt: now,
                  nextReminderAt: new Date(now.getTime() + REMINDER_INTERVAL_MS),
                }),
            deliveryLeaseUntil: null,
            lastDeliveryErrorCode: null,
          },
        },
      )
      .exec();
  }

  private async scheduleRetry(
    doc: ProfessionalReferenceDocument,
    reminder: boolean,
  ): Promise<void> {
    const attempts = doc.deliveryAttempts + 1;
    const retryDelay = Math.min(
      60_000 * 2 ** Math.min(attempts, 8),
      MAX_DELIVERY_RETRY_MS,
    );
    const retryAt = new Date(Date.now() + retryDelay);
    await this.referenceModel
      .updateOne(
        { _id: doc._id, status: ProfessionalReferenceStatus.PENDING },
        {
          $set: {
            deliveryAttempts: attempts,
            ...(reminder
              ? { nextReminderAt: retryAt }
              : { nextDeliveryAt: retryAt }),
            deliveryLeaseUntil: null,
            lastDeliveryErrorCode: 'DELIVERY_FAILED',
          },
        },
      )
      .exec();
  }

  private auditSnapshot(doc: ProfessionalReferenceDocument): Record<string, unknown> {
    return Object.fromEntries(
      REFERENCE_AUDIT_FIELDS.map((field) => [field, doc[field]]),
    );
  }

  private toSafeView(doc: ProfessionalReferenceDocument): SafeProfessionalReference {
    return {
      id: doc.id,
      status: doc.status,
      purposeType: doc.purposeType,
      disclosurePurpose: doc.disclosurePurpose,
      requestedClaims: doc.requestedClaims,
      employerOrganizationId: doc.employerOrganizationId,
      opportunityId: doc.opportunityId,
      channel: doc.channel,
      expiresAt: doc.expiresAt,
      candidateConsentAt: doc.candidateConsentAt,
      respondedAt: doc.respondedAt,
      initialDeliveryAt: doc.initialDeliveryAt,
      remindersSent: doc.remindersSent,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private unavailableIntent(): NotFoundException {
    return new NotFoundException('Reference request is not available');
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 11000,
  );
}
