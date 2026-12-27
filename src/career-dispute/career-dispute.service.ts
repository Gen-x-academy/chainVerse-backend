import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { Model, Types } from 'mongoose';
import {
  authorizeCareerAction,
  mapPlatformRoleToCareerRole,
} from '../career/access/career-access';
import { CareerReferenceCryptoService } from '../career/services/career-reference-crypto.service';
import { AuditAction } from '../common/audit/audit-action.enum';
import {
  systemAuditContext,
  type AuditContext,
} from '../common/audit/audit-context';
import { AuditService } from '../common/audit/audit.service';
import { OrganizationRole } from '../common/enums/organization-role.enum';
import { DomainException } from '../common/errors/domain.exception';
import {
  OrganizationMember,
  type OrganizationMemberDocument,
} from '../organization-member/schemas/organization-member.schema';
import { CareerDisputeCryptoService } from './career-dispute-crypto.service';
import {
  APPEAL_DAYS,
  APPEAL_RESPONSE_DAYS,
  DAY_MS,
  DisputeAction,
  DisputeOutcome,
  DisputeRemedy,
  DisputeSide,
  DisputeStatus,
  DisputeSubjectType,
  EvidenceVisibility,
  HoldState,
  MAX_STATEMENTS_PER_SIDE,
  otherSide,
  PARTY_INTENT_DAYS,
  PartyRole,
  PRIVATE_RETENTION_DAYS,
  RESPONSE_DAYS,
  TERMINAL_STATUSES,
} from './career-dispute.domain';
import type {
  DecideDisputeDto,
  DisputePageDto,
  DisputeSummaryDto,
  DisputeViewDto,
  FileDisputeDto,
  FileRefereeDisputeDto,
  ListDisputesQueryDto,
  ModerationQueueQueryDto,
  RefereeDisputeDto,
  StatementDto,
} from './career-dispute.dto';
import {
  accessDenied,
  alreadyFiled,
  disputeChanged,
  disputeNotFound,
  evidenceNotShared,
  idempotencyConflict,
  invalidRequest,
  invalidState,
  isDuplicateKey,
  notAllowed,
  responsePending,
  subjectBusy,
} from './career-dispute.errors';
import {
  CareerDispute,
  type CareerDisputeDocument,
  type DisputeDecision,
  type DisputeHistoryEntry,
  type DisputeNotice,
  type DisputeStatement,
  type NoticeKind,
  type RemedyResult,
} from './career-dispute.schema';
import { DisputeNotifierService } from './dispute-notifier.service';
import { DisputeSubjects } from './dispute-subjects';

export const CAREER_DISPUTE_EVENT = 'career.dispute.status_changed';
const TARGET = 'career_dispute';
const MAX_ATTEMPTS = 5;
const JOB_BATCH = 100;
const PAGE = 50;
const S = DisputeStatus;
const A = DisputeAction;

type Filing = Pick<
  FileDisputeDto,
  | 'subjectType'
  | 'subjectId'
  | 'category'
  | 'against'
  | 'statement'
  | 'evidence'
  | 'idempotencyKey'
>;

interface Change {
  action: DisputeAction;
  actor: DisputeHistoryEntry['actor'];
  context: AuditContext;
  status?: DisputeStatus;
  contentDigest?: string;
  set?: Record<string, unknown>;
  push?: Record<string, unknown>;
  unset?: Record<string, 1>;
  notify?: Partial<Record<DisputeSide, NoticeKind>>;
}

@Injectable()
export class CareerDisputeService {
  private readonly logger = new Logger(CareerDisputeService.name);

  constructor(
    @InjectModel(CareerDispute.name)
    private readonly disputes: Model<CareerDisputeDocument>,
    @InjectModel(OrganizationMember.name)
    private readonly members: Model<OrganizationMemberDocument>,
    private readonly subjects: DisputeSubjects,
    private readonly notifier: DisputeNotifierService,
    private readonly referenceCrypto: CareerReferenceCryptoService,
    private readonly crypto: CareerDisputeCryptoService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  // ── Filing ────────────────────────────────────────────────────────────────

  async file(
    dto: FileDisputeDto,
    actor: AuditContext,
  ): Promise<DisputeViewDto> {
    let key = `user:${actor.actorId}`;
    if (dto.organizationId) {
      if (!(await this.isOrgAdmin(dto.organizationId, actor.actorId))) {
        throw accessDenied();
      }
      key = `org:${dto.organizationId}`;
    }
    const doc = await this.open(dto, key, actor);
    return this.partyView(doc, DisputeSide.CLAIMANT);
  }

  /** Referees have no account; the reference link proves who they are. */
  async fileAsReferee(dto: FileRefereeDisputeDto): Promise<RefereeDisputeDto> {
    const intent = this.referenceCrypto.verifyIntent(dto.referenceIntent);
    if (!intent) throw disputeNotFound();
    const party = `referee:${intent.refereeIdentity}`;
    const doc = await this.open(
      {
        ...dto,
        subjectType: DisputeSubjectType.REFERENCE,
        subjectId: intent.referenceId,
      },
      party,
      refereeContext(),
    );
    const id = doc._id.toString();
    return {
      dispute: this.partyView(doc, DisputeSide.CLAIMANT),
      partyIntent: this.crypto.createPartyIntent({
        id,
        party,
        exp: createdAt(doc).getTime() + PARTY_INTENT_DAYS * DAY_MS,
      }),
    };
  }

  private async open(
    dto: Filing,
    claimantKey: string,
    context: AuditContext,
  ): Promise<CareerDisputeDocument> {
    const adapter = this.subjects.for(dto.subjectType);
    const subject = await adapter.load(dto.subjectId);
    const claimantRole = roleOf(subject?.parties, claimantKey);
    if (!subject || !claimantRole) throw disputeNotFound();

    const requestKey = `${claimantKey}:${dto.idempotencyKey}`;
    const requestDigest = this.crypto.mac('request:v1', {
      subjectType: dto.subjectType,
      subjectId: dto.subjectId,
      category: dto.category,
      against: dto.against,
      statement: dto.statement,
      evidence: plainEvidence(dto),
    });
    const replay = await this.disputes.findOne({ requestKey }).exec();
    if (replay) return this.sameRequest(replay, requestDigest);

    if (!adapter.categoriesFor(claimantRole).includes(dto.category)) {
      throw notAllowed(
        `A ${claimantRole} cannot file a ${dto.category} dispute about this item`,
      );
    }
    const respondentKey = subject.parties[dto.against];
    if (!respondentKey || respondentKey === claimantKey) {
      throw notAllowed(`This dispute cannot be filed against ${dto.against}`);
    }
    // No notice means no fair chance to answer, so do not start one.
    if (!this.notifier.canReach(respondentKey)) {
      throw notAllowed(
        'A referee cannot be notified, so a dispute cannot be filed against them',
      );
    }

    const _id = new Types.ObjectId();
    const id = _id.toString();
    const now = new Date();
    const statement = this.statement(id, DisputeSide.CLAIMANT, dto, now);
    const first = {
      revision: 1,
      action: A.FILED,
      status: S.OPEN,
      actor: DisputeSide.CLAIMANT,
      contentDigest: statement.digest,
      at: now,
    };
    let doc: CareerDisputeDocument;
    try {
      doc = await this.disputes.create({
        _id,
        subjectType: dto.subjectType,
        subjectId: dto.subjectId,
        organizationId: subject.organizationId,
        category: dto.category,
        claimant: { role: claimantRole, key: claimantKey },
        respondent: { role: dto.against, key: respondentKey },
        status: S.OPEN,
        awaiting: DisputeSide.RESPONDENT,
        responseDueAt: inDays(now, RESPONSE_DAYS),
        statements: [statement],
        history: [{ ...first, chain: this.chain(id, null, first) }],
        notices: [notice(DisputeSide.RESPONDENT, 'response_needed')],
        hold: adapter.freezes ? HoldState.PENDING : HoldState.NONE,
        requestKey,
        requestDigest,
        claimLock: [
          dto.subjectType,
          dto.subjectId,
          dto.category,
          claimantKey,
          dto.against,
        ].join('|'),
        subjectLock: `${dto.subjectType}|${dto.subjectId}`,
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const winner = await this.disputes.findOne({ requestKey }).exec();
      if (winner) return this.sameRequest(winner, requestDigest);
      const { keyPattern } = error as { keyPattern?: object };
      const locked = keyPattern && 'subjectLock' in keyPattern;
      throw locked ? subjectBusy() : alreadyFiled();
    }
    await this.record(doc, null, A.FILED, context);
    await this.afterWrite(doc);
    return (await this.disputes.findById(_id).exec()) ?? doc;
  }

  private sameRequest(
    doc: CareerDisputeDocument,
    digest: string,
  ): CareerDisputeDocument {
    if (doc.requestDigest !== digest) throw idempotencyConflict();
    return doc;
  }

  // ── Party actions (shared by accounts and referee links) ──────────────────

  async get(id: string, actor: AuditContext): Promise<DisputeViewDto> {
    const { doc, side } = await this.asParty(id, actor);
    return this.partyView(doc, side);
  }

  async addStatement(
    id: string,
    dto: StatementDto,
    actor: AuditContext,
  ): Promise<DisputeViewDto> {
    const { doc, side } = await this.asParty(id, actor);
    return this.submit(doc, side, dto, actor, false);
  }

  async appeal(
    id: string,
    dto: StatementDto,
    actor: AuditContext,
  ): Promise<DisputeViewDto> {
    const { doc, side } = await this.asParty(id, actor);
    return this.submit(doc, side, dto, actor, true);
  }

  async withdraw(id: string, actor: AuditContext): Promise<DisputeViewDto> {
    const { doc, side } = await this.asParty(id, actor);
    return this.withdrawAs(doc, side, actor);
  }

  async getAsReferee(partyIntent: string): Promise<DisputeViewDto> {
    const { doc, side } = await this.asReferee(partyIntent);
    return this.partyView(doc, side);
  }

  async addStatementAsReferee(
    partyIntent: string,
    dto: StatementDto,
    isAppeal: boolean,
  ): Promise<DisputeViewDto> {
    const { doc, side } = await this.asReferee(partyIntent);
    return this.submit(doc, side, dto, refereeContext(), isAppeal);
  }

  async withdrawAsReferee(partyIntent: string): Promise<DisputeViewDto> {
    const { doc, side } = await this.asReferee(partyIntent);
    return this.withdrawAs(doc, side, refereeContext());
  }

  async listMine(
    query: ListDisputesQueryDto,
    actor: AuditContext,
  ): Promise<DisputePageDto> {
    let key = `user:${actor.actorId}`;
    if (query.organizationId) {
      if (!(await this.isOrgAdmin(query.organizationId, actor.actorId))) {
        throw accessDenied();
      }
      key = `org:${query.organizationId}`;
    }
    const limit = query.limit ?? PAGE;
    const docs = await this.disputes
      .find({
        $or: [{ 'claimant.key': key }, { 'respondent.key': key }],
        ...(query.cursor ? { _id: { $lt: query.cursor } } : {}),
      })
      .sort({ _id: -1 })
      .limit(limit + 1)
      .exec();
    return page(docs, limit, (doc) => ({
      ...summary(doc),
      yourSide:
        doc.claimant.key === key
          ? DisputeSide.CLAIMANT
          : DisputeSide.RESPONDENT,
    }));
  }

  private async submit(
    initial: CareerDisputeDocument,
    side: DisputeSide,
    dto: StatementDto,
    context: AuditContext,
    isAppeal: boolean,
  ): Promise<DisputeViewDto> {
    const updated = await this.retrying(initial, (doc) => {
      const id = doc._id.toString();
      const now = new Date();
      const entry = this.statement(id, side, dto, now);
      const existing = doc.statements.find(
        (s) => s.side === side && s.key === dto.idempotencyKey,
      );
      if (existing) {
        if (existing.digest !== entry.digest) throw idempotencyConflict();
        return null;
      }
      if (isAppeal) {
        if (doc.status !== S.DECIDED) {
          throw invalidState(`A dispute that is ${doc.status} has no appeal`);
        }
        if (!doc.appealUntil || doc.appealUntil <= now) {
          throw invalidState('The time to appeal has ended');
        }
        return {
          action: A.APPEALED,
          status: S.APPEALED,
          actor: side,
          context,
          contentDigest: entry.digest,
          push: { statements: entry },
          set: {
            awaiting: otherSide(side),
            responseDueAt: inDays(now, APPEAL_RESPONSE_DAYS),
          },
          notify: { [otherSide(side)]: 'response_needed' },
        };
      }
      if (doc.status !== S.OPEN && doc.status !== S.APPEALED) {
        throw invalidState(
          `A dispute that is ${doc.status} is closed to replies`,
        );
      }
      const count = doc.statements.filter((s) => s.side === side).length;
      if (count >= MAX_STATEMENTS_PER_SIDE) {
        throw invalidState('You have reached the statement limit');
      }
      return {
        action: A.STATEMENT_ADDED,
        actor: side,
        context,
        contentDigest: entry.digest,
        push: { statements: entry },
        set: doc.awaiting === side ? { awaiting: null } : {},
        notify: { [otherSide(side)]: 'update' },
      };
    });
    return this.partyView(updated, side);
  }

  private async withdrawAs(
    initial: CareerDisputeDocument,
    side: DisputeSide,
    context: AuditContext,
  ): Promise<DisputeViewDto> {
    if (side !== DisputeSide.CLAIMANT) throw accessDenied();
    const updated = await this.retrying(initial, (doc) => {
      if (doc.status === S.WITHDRAWN) return null;
      if (doc.status !== S.OPEN) {
        throw invalidState(
          `A dispute that is ${doc.status} cannot be withdrawn`,
        );
      }
      return {
        action: A.WITHDRAWN,
        status: S.WITHDRAWN,
        actor: side,
        context,
        set: { awaiting: null },
        unset: { claimLock: 1 },
        notify: { [DisputeSide.RESPONDENT]: 'update' },
      };
    });
    return this.partyView(updated, side);
  }

  // ── Moderation ────────────────────────────────────────────────────────────

  async queue(
    query: ModerationQueueQueryDto,
    actor: AuditContext,
  ): Promise<DisputePageDto> {
    assertModerator(actor);
    const docs = await this.disputes
      .find({
        status: { $in: [S.OPEN, S.APPEALED] },
        ...(query.cursor ? { _id: { $gt: query.cursor } } : {}),
      })
      .sort({ _id: 1 })
      .limit(PAGE + 1)
      .exec();
    return page(docs, PAGE, summary);
  }

  async getForModeration(
    id: string,
    actor: AuditContext,
  ): Promise<DisputeViewDto> {
    const doc = await this.asModerator(id, actor);
    await this.audit.record({
      action: AuditAction.CAREER_DISPUTE_READ,
      context: actor,
      target: { type: TARGET, id },
      after: { revision: doc.revision },
    });
    return this.view(doc, null);
  }

  /** First decision on an open dispute, or the final one on an appeal. */
  async decide(
    id: string,
    dto: DecideDisputeDto,
    actor: AuditContext,
  ): Promise<DisputeViewDto> {
    const doc = await this.asModerator(id, actor);
    const remedies = [...dto.remedies].sort();
    const digest = this.crypto.mac('content:v1', {
      id,
      expectedRevision: dto.expectedRevision,
      outcome: dto.outcome,
      remedies,
      reasons: dto.reasons,
      citedEvidence: [...dto.citedEvidence].sort(),
      decidedBy: actor.actorId,
    });
    if (doc.decisions.some((d) => d.digest === digest)) {
      return this.view(doc, null); // retry
    }
    if (doc.status !== S.OPEN && doc.status !== S.APPEALED) {
      throw invalidState(`A dispute that is ${doc.status} cannot be decided`);
    }
    if (doc.revision !== dto.expectedRevision) throw disputeChanged();
    if (doc.decisions.some((d) => d.decidedBy === actor.actorId)) {
      throw accessDenied(); // an appeal needs a different moderator
    }
    const now = new Date();
    this.assertHeard(doc, now);
    this.assertDecision(doc, dto);

    const isAppeal = doc.status === S.APPEALED;
    const decisionId = randomUUID();
    const decision: DisputeDecision = {
      id: decisionId,
      appeal: isAppeal,
      outcome: dto.outcome,
      remedies,
      encryptedReasons: this.crypto.encrypt(dto.reasons, `${id}:${decisionId}`),
      digest,
      decidedBy: actor.actorId,
      at: now,
    };
    const updated = await this.write(doc, {
      action: isAppeal ? A.APPEAL_DECIDED : A.DECIDED,
      status: isAppeal ? S.FINAL : S.DECIDED,
      actor: 'moderator',
      context: actor,
      contentDigest: this.decisionDigest(id, decision),
      set: {
        awaiting: null,
        appealUntil: isAppeal ? null : inDays(now, APPEAL_DAYS),
      },
      push: { decisions: decision },
      notify: {
        [DisputeSide.CLAIMANT]: 'update',
        [DisputeSide.RESPONDENT]: 'update',
      },
    });
    if (!updated) {
      // A double-submitted decision may have been stored by the other request.
      const current = await this.disputes.findById(id).exec();
      if (!current?.decisions.some((d) => d.digest === digest)) {
        throw disputeChanged();
      }
      return this.view(current, null);
    }
    return this.view(updated, null);
  }

  /** The other side has answered, or was told and let the deadline pass. */
  private assertHeard(doc: CareerDisputeDocument, now: Date): void {
    const { awaiting } = doc;
    if (!awaiting) return;
    if (doc.responseDueAt > now) throw responsePending();
    const undelivered = doc.notices.some(
      (n) =>
        n.side === awaiting && n.kind === 'response_needed' && !n.deliveredAt,
    );
    if (undelivered) throw responsePending();
  }

  private assertDecision(
    doc: CareerDisputeDocument,
    dto: DecideDisputeDto,
  ): void {
    const allowed = this.subjects.for(doc.subjectType).remedies;
    if (dto.remedies.some((remedy) => !allowed.includes(remedy))) {
      throw invalidRequest('A remedy does not apply to this kind of item');
    }
    if (
      (dto.outcome === DisputeOutcome.DISMISSED) !==
      (dto.remedies.length === 0)
    ) {
      throw invalidRequest(
        'Dismissed disputes take no remedies; other outcomes need at least one',
      );
    }
    if (
      dto.remedies.includes(DisputeRemedy.REFUND_REWARD) &&
      dto.remedies.includes(DisputeRemedy.RELEASE_REWARD)
    ) {
      throw invalidRequest('A reward cannot be both released and refunded');
    }
    const shared = new Set(
      doc.statements
        .flatMap((s) => s.evidence)
        .filter((e) => e.visibility === EvidenceVisibility.SHARED)
        .map((e) => e.ref),
    );
    if (dto.citedEvidence.some((ref) => !shared.has(ref))) {
      throw evidenceNotShared();
    }
  }

  // ── Jobs ──────────────────────────────────────────────────────────────────

  /** Each step repeats safely, so replicas may run this concurrently. */
  @Cron(CronExpression.EVERY_10_MINUTES, { name: 'career-dispute-lifecycle' })
  async runLifecycleJobs(now = new Date()): Promise<{
    finalized: number;
    recovered: number;
    purged: number;
  }> {
    const ended = await this.disputes
      .find({ status: S.DECIDED, appealUntil: { $lte: now } })
      .limit(JOB_BATCH)
      .exec();
    let finalized = 0;
    for (const doc of ended) {
      const updated = await this.guarded(doc, () =>
        this.write(doc, {
          action: A.APPEAL_WINDOW_ENDED,
          status: S.FINAL,
          actor: 'system',
          context: systemAuditContext(),
          set: { appealUntil: null },
        }),
      );
      if (updated) finalized++;
    }

    // Holds, remedies, notices and events interrupted by a crash or failure.
    const unfinished = await this.disputes
      .find({
        $or: [
          { hold: HoldState.PENDING },
          { status: { $in: TERMINAL_STATUSES }, concludedAt: null },
          { 'notices.deliveredAt': null, 'notices.0': { $exists: true } },
          { $expr: { $lt: ['$publishedRevision', '$revision'] } },
        ],
      })
      .limit(JOB_BATCH)
      .exec();
    for (const doc of unfinished) await this.afterWrite(doc);

    const due = await this.disputes
      .find({ purgeAt: { $ne: null, $lte: now } })
      .limit(JOB_BATCH)
      .exec();
    for (const doc of due) {
      await this.disputes
        .updateOne(
          { _id: doc._id },
          {
            $set: {
              'statements.$[].encryptedText': null,
              'statements.$[].evidence.$[].ref': null,
              ...(doc.decisions.length
                ? { 'decisions.$[].encryptedReasons': null }
                : {}),
              purgeAt: null,
            },
          },
        )
        .exec();
    }
    return { finalized, recovered: unfinished.length, purged: due.length };
  }

  /** Follow-up work. Failures are logged and picked up again by the job. */
  private async afterWrite(doc: CareerDisputeDocument): Promise<void> {
    if (doc.hold === HoldState.PENDING) {
      await this.guarded(doc, () => this.placeHold(doc));
    }
    if (TERMINAL_STATUSES.includes(doc.status) && !doc.concludedAt) {
      await this.guarded(doc, () => this.conclude(doc));
    }
    for (const pending of doc.notices.filter((n) => !n.deliveredAt)) {
      await this.guarded(doc, () => this.deliver(doc, pending));
    }
    await this.guarded(doc, () => this.publish(doc));
  }

  private async placeHold(doc: CareerDisputeDocument): Promise<void> {
    const held = await this.subjects
      .for(doc.subjectType)
      .hold(disputeRef(doc), systemAuditContext());
    await this.disputes
      .updateOne(
        { _id: doc._id, hold: HoldState.PENDING },
        { $set: { hold: held ? HoldState.HELD : HoldState.NONE } },
      )
      .exec();
  }

  /**
   * Carry out the last decision and only then free the item for a new
   * dispute. Remedies run once the outcome is final, never during an appeal.
   */
  private async conclude(doc: CareerDisputeDocument): Promise<void> {
    const decision = doc.decisions.at(-1);
    const remedies = decision?.remedies ?? [];
    const results = await this.subjects
      .for(doc.subjectType)
      .conclude(disputeRef(doc), remedies, systemAuditContext());
    const now = new Date();
    // Losing this race means another worker already recorded the same result.
    await this.write(doc, {
      action: A.CONCLUDED,
      actor: 'system',
      context: systemAuditContext(),
      contentDigest: this.resultsDigest(results),
      set: {
        remedyResults: results,
        concludedAt: now,
        purgeAt: inDays(now, PRIVATE_RETENTION_DAYS),
      },
      unset: { subjectLock: 1 },
      notify: decision
        ? {
            [DisputeSide.CLAIMANT]: 'update',
            [DisputeSide.RESPONDENT]: 'update',
          }
        : {},
    });
  }

  private async deliver(
    doc: CareerDisputeDocument,
    pending: DisputeNotice,
  ): Promise<void> {
    await this.notifier.deliver(
      doc[pending.side].key,
      pending.id,
      pending.kind,
      doc._id.toString(),
    );
    await this.disputes
      .updateOne(
        { _id: doc._id },
        { $set: { 'notices.$[n].deliveredAt': new Date() } },
        { arrayFilters: [{ 'n.id': pending.id, 'n.deliveredAt': null }] },
      )
      .exec();
  }

  /** Claim the revision, then emit; release the claim if a listener throws. */
  private async publish(doc: CareerDisputeDocument): Promise<void> {
    const claim = await this.disputes
      .updateOne(
        { _id: doc._id, publishedRevision: { $lt: doc.revision } },
        { $set: { publishedRevision: doc.revision } },
      )
      .exec();
    if (claim.modifiedCount !== 1) return;
    const disputeId = doc._id.toString();
    try {
      this.events.emit(CAREER_DISPUTE_EVENT, {
        eventId: `${disputeId}:${doc.revision}`,
        disputeId,
        subjectType: doc.subjectType,
        status: doc.status,
        revision: doc.revision,
      });
    } catch (error) {
      await this.disputes
        .updateOne(
          { _id: doc._id, publishedRevision: doc.revision },
          { $set: { publishedRevision: doc.revision - 1 } },
        )
        .exec();
      throw error;
    }
  }

  /** Never logs the error itself: it could echo private content. */
  private async guarded<T>(
    doc: CareerDisputeDocument,
    work: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await work();
    } catch (error) {
      const code =
        error instanceof DomainException ? error.errorCode : 'STEP_FAILED';
      this.logger.warn(
        `Dispute follow-up deferred id=${doc._id.toString()} code=${code}`,
      );
      return null;
    }
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  /**
   * The only way a dispute changes: compare-and-set on revision, with one
   * chained history entry per change. Returns null if the revision moved.
   */
  private async write(
    doc: CareerDisputeDocument,
    change: Change,
  ): Promise<CareerDisputeDocument | null> {
    const status = change.status ?? doc.status;
    const entry = {
      revision: doc.revision + 1,
      action: change.action,
      status,
      actor: change.actor,
      contentDigest: change.contentDigest ?? null,
      at: new Date(),
    };
    const previous = doc.history.at(-1)?.chain ?? null;
    const notices = Object.entries(change.notify ?? {})
      .map(([side, kind]) => notice(side as DisputeSide, kind))
      .filter((n) => this.notifier.canReach(doc[n.side].key));
    const updated = await this.disputes
      .findOneAndUpdate(
        { _id: doc._id, revision: doc.revision },
        {
          $set: { ...change.set, status },
          $inc: { revision: 1 },
          $push: {
            ...change.push,
            history: {
              ...entry,
              chain: this.chain(doc._id.toString(), previous, entry),
            },
            notices: { $each: notices },
          },
          ...(change.unset ? { $unset: change.unset } : {}),
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!updated) return null;
    await this.record(updated, doc.status, change.action, change.context);
    await this.afterWrite(updated);
    return (await this.disputes.findById(doc._id).exec()) ?? updated;
  }

  /** Re-evaluates the rules on fresh state after losing a race. */
  private async retrying(
    initial: CareerDisputeDocument,
    plan: (doc: CareerDisputeDocument) => Change | null,
  ): Promise<CareerDisputeDocument> {
    let doc: CareerDisputeDocument | null = initial;
    for (let attempt = 0; attempt < MAX_ATTEMPTS && doc; attempt++) {
      const change = plan(doc);
      if (!change) return doc;
      const updated = await this.write(doc, change);
      if (updated) return updated;
      doc = await this.disputes.findById(initial._id).exec();
    }
    throw disputeChanged();
  }

  private async record(
    doc: CareerDisputeDocument,
    from: DisputeStatus | null,
    action: DisputeAction,
    context: AuditContext,
  ): Promise<void> {
    await this.audit.record({
      action: AuditAction.CAREER_DISPUTE_CHANGED,
      context,
      target: { type: TARGET, id: doc._id.toString() },
      before: from ? { status: from } : null,
      after: { status: doc.status, revision: doc.revision },
      reason: action,
    });
  }

  private statement(
    disputeId: string,
    side: DisputeSide,
    dto: StatementDto,
    at: Date,
  ): DisputeStatement {
    const id = randomUUID();
    const evidence = plainEvidence(dto);
    return {
      id,
      side,
      key: dto.idempotencyKey,
      encryptedText: this.crypto.encrypt(dto.statement, `${disputeId}:${id}`),
      digest: this.statementDigest(disputeId, side, dto.statement, evidence),
      evidence,
      at,
    };
  }

  private chain(
    id: string,
    previous: string | null,
    entry: Omit<DisputeHistoryEntry, 'chain'>,
  ): string {
    return this.crypto.mac('history:v1', {
      id,
      previous,
      revision: entry.revision,
      action: entry.action,
      status: entry.status,
      actor: entry.actor,
      contentDigest: entry.contentDigest,
      at: entry.at,
    });
  }

  /** Detects history, decisions or remedies altered outside this service. */
  private isIntact(doc: CareerDisputeDocument): boolean {
    let previous: string | null = null;
    for (const [index, entry] of doc.history.entries()) {
      if (
        entry.revision !== index + 1 ||
        entry.chain !== this.chain(doc._id.toString(), previous, entry)
      ) {
        return false;
      }
      previous = entry.chain;
    }
    const id = doc._id.toString();
    const recorded = new Set(doc.history.map((entry) => entry.contentDigest));
    return (
      doc.history.length === doc.revision &&
      doc.history.at(-1)?.status === doc.status &&
      doc.statements.every((s) => {
        if (!recorded.has(s.digest)) return false;
        if (!s.encryptedText) return true; // erased: the digest is what remains
        const statement = this.crypto.decrypt(s.encryptedText, `${id}:${s.id}`);
        return (
          s.digest === this.statementDigest(id, s.side, statement, s.evidence)
        );
      }) &&
      doc.decisions.every((d) => recorded.has(this.decisionDigest(id, d))) &&
      (!doc.concludedAt || recorded.has(this.resultsDigest(doc.remedyResults)))
    );
  }

  private statementDigest(
    disputeId: string,
    side: DisputeSide,
    statement: string,
    evidence: DisputeStatement['evidence'],
  ): string {
    return this.crypto.mac('content:v1', {
      disputeId,
      side,
      statement,
      evidence: evidence.map(({ ref, visibility }) => ({ ref, visibility })),
    });
  }

  private decisionDigest(disputeId: string, d: DisputeDecision): string {
    return this.crypto.mac('content:v1', {
      disputeId,
      id: d.id,
      appeal: d.appeal,
      outcome: d.outcome,
      remedies: [...d.remedies],
      decidedBy: d.decidedBy,
      request: d.digest,
    });
  }

  private resultsDigest(results: RemedyResult[]): string {
    return this.crypto.mac(
      'content:v1',
      results.map(({ remedy, applied }) => ({ remedy, applied })),
    );
  }

  // ── Access ────────────────────────────────────────────────────────────────

  /** Outsiders get the same answer as for a dispute that does not exist. */
  private async asParty(id: string, actor: AuditContext) {
    const doc = await this.disputes.findById(id).exec();
    if (!doc) throw disputeNotFound();
    const parties = [
      [DisputeSide.CLAIMANT, doc.claimant.key],
      [DisputeSide.RESPONDENT, doc.respondent.key],
    ] as const;
    for (const [side, key] of parties) {
      if (key === `user:${actor.actorId}`) return { doc, side };
    }
    for (const [side, key] of parties) {
      if (
        key.startsWith('org:') &&
        (await this.isOrgAdmin(key.slice(4), actor.actorId))
      ) {
        return { doc, side };
      }
    }
    throw disputeNotFound();
  }

  private async asReferee(partyIntent: string) {
    const intent = this.crypto.verifyPartyIntent(partyIntent);
    const doc = intent && (await this.disputes.findById(intent.id).exec());
    if (!doc || doc.claimant.key !== intent.party) throw disputeNotFound();
    return { doc, side: DisputeSide.CLAIMANT };
  }

  /** Moderators must have no stake in the dispute or in the employer. */
  private async asModerator(
    id: string,
    actor: AuditContext,
  ): Promise<CareerDisputeDocument> {
    assertModerator(actor);
    const doc = await this.disputes.findById(id).exec();
    if (!doc) throw disputeNotFound();
    const subject = await this.subjects
      .for(doc.subjectType)
      .load(doc.subjectId);
    const involved = [
      doc.claimant.key,
      doc.respondent.key,
      ...Object.values(subject?.parties ?? {}),
    ];
    if (involved.includes(`user:${actor.actorId}`)) throw accessDenied();
    if (
      doc.organizationId &&
      (await this.members
        .exists({
          organizationId: doc.organizationId,
          userId: actor.actorId,
          deletedAt: null,
        })
        .exec())
    ) {
      throw accessDenied();
    }
    return doc;
  }

  private async isOrgAdmin(
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    return Boolean(
      await this.members
        .exists({
          organizationId,
          userId,
          deletedAt: null,
          role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] },
        })
        .exec(),
    );
  }

  // ── Views ─────────────────────────────────────────────────────────────────

  private partyView(
    doc: CareerDisputeDocument,
    side: DisputeSide,
  ): DisputeViewDto {
    return { ...this.view(doc, side), yourSide: side };
  }

  /** `side` null is a moderator, who sees all evidence references. */
  private view(
    doc: CareerDisputeDocument,
    side: DisputeSide | null,
  ): DisputeViewDto {
    const id = doc._id.toString();
    return {
      ...summary(doc),
      statements: doc.statements.map((s) => {
        const visible = s.evidence.filter(
          (e) =>
            side === null ||
            side === s.side ||
            e.visibility === EvidenceVisibility.SHARED,
        );
        return {
          id: s.id,
          side: s.side,
          at: s.at,
          text: s.encryptedText
            ? this.crypto.decrypt(s.encryptedText, `${id}:${s.id}`)
            : null,
          evidence: visible.map(({ ref, visibility }) => ({ ref, visibility })),
          withheldEvidence: s.evidence.length - visible.length,
        };
      }),
      decisions: doc.decisions.map((d) => ({
        id: d.id,
        appeal: d.appeal,
        outcome: d.outcome,
        remedies: d.remedies,
        reasons: d.encryptedReasons
          ? this.crypto.decrypt(d.encryptedReasons, `${id}:${d.id}`)
          : null,
        at: d.at,
      })),
      remedyResults: doc.remedyResults.map(({ remedy, applied }) => ({
        remedy,
        applied,
      })),
      concludedAt: doc.concludedAt,
      history: doc.history.map(({ revision, action, status, actor, at }) => ({
        revision,
        action,
        status,
        actor,
        at,
      })),
      historyIntact: this.isIntact(doc),
    };
  }
}

function summary(doc: CareerDisputeDocument): DisputeSummaryDto {
  return {
    id: doc._id.toString(),
    subjectType: doc.subjectType,
    subjectId: doc.subjectId,
    category: doc.category,
    claimantRole: doc.claimant.role,
    respondentRole: doc.respondent.role,
    status: doc.status,
    revision: doc.revision,
    awaiting: doc.awaiting,
    responseDueAt: doc.responseDueAt,
    appealUntil: doc.appealUntil,
  };
}

function page(
  docs: CareerDisputeDocument[],
  limit: number,
  view: (doc: CareerDisputeDocument) => DisputeSummaryDto,
): DisputePageDto {
  return {
    items: docs.slice(0, limit).map(view),
    nextCursor: docs.length > limit ? docs[limit - 1]._id.toString() : null,
  };
}

function assertModerator(actor: AuditContext): void {
  const decision = authorizeCareerAction({
    role: mapPlatformRoleToCareerRole(actor.actorRole),
    permission: 'moderation:act',
    actorId: actor.actorId,
  });
  if (!decision.allowed) throw accessDenied();
}

function roleOf(
  parties: Partial<Record<PartyRole, string>> | undefined,
  key: string,
): PartyRole | undefined {
  return Object.values(PartyRole).find((role) => parties?.[role] === key);
}

const inDays = (from: Date, days: number): Date =>
  new Date(from.getTime() + days * DAY_MS);

const createdAt = (doc: CareerDisputeDocument): Date => doc.history[0].at;

const notice = (side: DisputeSide, kind: NoticeKind): DisputeNotice => ({
  id: randomUUID(),
  side,
  kind,
  deliveredAt: null,
});

const plainEvidence = (dto: Pick<StatementDto, 'evidence'>) =>
  (dto.evidence ?? [])
    .map(({ ref, visibility }) => ({ ref, visibility }))
    .sort((a, b) => (a.ref < b.ref ? -1 : 1));

const disputeRef = (doc: CareerDisputeDocument) => ({
  id: doc._id.toString(),
  subjectId: doc.subjectId,
  organizationId: doc.organizationId,
  category: doc.category,
});

const refereeContext = (): AuditContext =>
  systemAuditContext('career-dispute-intent', 'external-referee');
