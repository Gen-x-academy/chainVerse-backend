import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  DisputeAction,
  DisputeCategory,
  DisputeOutcome,
  DisputeRemedy,
  DisputeSide,
  DisputeStatus,
  DisputeSubjectType,
  EvidenceVisibility,
  HoldState,
  PartyRole,
} from './career-dispute.domain';

const enumProp = (values: object, required = true) => ({
  type: String,
  enum: Object.values(values) as string[],
  required,
});

/** `key` is `user:<id>`, `org:<id>` or `referee:<keyed fingerprint>`. */
@Schema({ _id: false })
export class DisputeParty {
  @Prop(enumProp(PartyRole)) role!: PartyRole;
  @Prop({ required: true, type: String }) key!: string;
}
const DisputePartySchema = SchemaFactory.createForClass(DisputeParty);

@Schema({ _id: false })
export class DisputeEvidence {
  /** Opaque id in the evidence store; null once erased. */
  @Prop({ type: String, default: null }) ref!: string | null;
  @Prop(enumProp(EvidenceVisibility)) visibility!: EvidenceVisibility;
}
const DisputeEvidenceSchema = SchemaFactory.createForClass(DisputeEvidence);

@Schema({ _id: false })
export class DisputeStatement {
  @Prop({ required: true }) id!: string;
  @Prop(enumProp(DisputeSide)) side!: DisputeSide;
  @Prop({ required: true }) key!: string;
  /** AES-256-GCM; null once erased. */
  @Prop({ type: String, default: null }) encryptedText!: string | null;
  /** Keyed digest of text and evidence; survives erasure. */
  @Prop({ required: true }) digest!: string;
  @Prop({ type: [DisputeEvidenceSchema], default: [] })
  evidence!: DisputeEvidence[];
  @Prop({ required: true, type: Date }) at!: Date;
}
const DisputeStatementSchema = SchemaFactory.createForClass(DisputeStatement);

@Schema({ _id: false })
export class DisputeDecision {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) appeal!: boolean;
  @Prop(enumProp(DisputeOutcome)) outcome!: DisputeOutcome;
  @Prop({ type: [String], default: [] }) remedies!: DisputeRemedy[];
  @Prop({ type: String, default: null }) encryptedReasons!: string | null;
  @Prop({ required: true }) digest!: string;
  @Prop({ required: true }) decidedBy!: string;
  @Prop({ required: true, type: Date }) at!: Date;
}
const DisputeDecisionSchema = SchemaFactory.createForClass(DisputeDecision);

@Schema({ _id: false })
export class RemedyResult {
  @Prop(enumProp(DisputeRemedy)) remedy!: DisputeRemedy;
  @Prop({ required: true }) applied!: boolean;
}
const RemedyResultSchema = SchemaFactory.createForClass(RemedyResult);

/** Each entry is chained to the one before it with a keyed digest. */
@Schema({ _id: false })
export class DisputeHistoryEntry {
  @Prop({ required: true }) revision!: number;
  @Prop(enumProp(DisputeAction)) action!: DisputeAction;
  @Prop(enumProp(DisputeStatus)) status!: DisputeStatus;
  @Prop({ required: true, type: String }) actor!:
    | DisputeSide
    | 'moderator'
    | 'system';
  /** Digest of the statement, decision or remedy results, if any. */
  @Prop({ type: String, default: null }) contentDigest!: string | null;
  @Prop({ required: true, type: Date }) at!: Date;
  @Prop({ required: true }) chain!: string;
}
const DisputeHistoryEntrySchema =
  SchemaFactory.createForClass(DisputeHistoryEntry);

export type NoticeKind = 'response_needed' | 'update';

@Schema({ _id: false })
export class DisputeNotice {
  @Prop({ required: true }) id!: string;
  @Prop(enumProp(DisputeSide)) side!: DisputeSide;
  @Prop({ required: true, type: String }) kind!: NoticeKind;
  @Prop({ type: Date, default: null }) deliveredAt!: Date | null;
}
const DisputeNoticeSchema = SchemaFactory.createForClass(DisputeNotice);

export type CareerDisputeDocument = HydratedDocument<CareerDispute>;

@Schema({ timestamps: true, collection: 'career_disputes' })
export class CareerDispute {
  @Prop({ ...enumProp(DisputeSubjectType), immutable: true })
  subjectType!: DisputeSubjectType;
  @Prop({ required: true, immutable: true }) subjectId!: string;
  /** Tenant the disputed item belongs to, when it has one. */
  @Prop({ type: String, default: null, immutable: true })
  organizationId!: string | null;
  @Prop({ ...enumProp(DisputeCategory), immutable: true })
  category!: DisputeCategory;
  @Prop({ type: DisputePartySchema, required: true }) claimant!: DisputeParty;
  @Prop({ type: DisputePartySchema, required: true }) respondent!: DisputeParty;

  @Prop(enumProp(DisputeStatus)) status!: DisputeStatus;
  @Prop({ required: true, default: 1 }) revision!: number;
  @Prop({ required: true, default: 0 }) publishedRevision!: number;

  /** Side whose reply is outstanding; null once received. */
  @Prop({ type: String, default: null }) awaiting!: DisputeSide | null;
  @Prop({ required: true, type: Date }) responseDueAt!: Date;
  @Prop({ type: Date, default: null }) appealUntil!: Date | null;

  @Prop({ type: [DisputeStatementSchema], default: [] })
  statements!: DisputeStatement[];
  @Prop({ type: [DisputeDecisionSchema], default: [] })
  decisions!: DisputeDecision[];
  @Prop({ type: [DisputeHistoryEntrySchema], default: [] })
  history!: DisputeHistoryEntry[];
  @Prop({ type: [DisputeNoticeSchema], default: [] })
  notices!: DisputeNotice[];

  @Prop(enumProp(HoldState)) hold!: HoldState;
  @Prop({ type: [RemedyResultSchema], default: [] })
  remedyResults!: RemedyResult[];
  /** Set once hold and remedies are fully carried out. */
  @Prop({ type: Date, default: null }) concludedAt!: Date | null;
  @Prop({ type: Date, default: null }) purgeAt!: Date | null;

  @Prop({ required: true }) requestKey!: string;
  @Prop({ required: true }) requestDigest!: string;
  // Absent (never null) once released: these indexes are sparse.
  @Prop({ type: String }) claimLock?: string;
  @Prop({ type: String }) subjectLock?: string;
}

export const CareerDisputeSchema = SchemaFactory.createForClass(CareerDispute);
CareerDisputeSchema.index({ requestKey: 1 }, { unique: true });
CareerDisputeSchema.index({ claimLock: 1 }, { unique: true, sparse: true });
CareerDisputeSchema.index({ subjectLock: 1 }, { unique: true, sparse: true });
CareerDisputeSchema.index({ 'claimant.key': 1, _id: -1 });
CareerDisputeSchema.index({ 'respondent.key': 1, _id: -1 });
CareerDisputeSchema.index({ status: 1, _id: 1 });
CareerDisputeSchema.index({ status: 1, appealUntil: 1 });
CareerDisputeSchema.index({ purgeAt: 1 }, { sparse: true });
