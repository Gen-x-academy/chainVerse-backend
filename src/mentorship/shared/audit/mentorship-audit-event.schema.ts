import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type MentorshipAuditEventDocument = HydratedDocument<MentorshipAuditEvent>;

/**
 * Append-only audit trail for mentorship form, eligibility and review actions.
 *
 * Privacy: `metadata` must never contain applicant answers or conflict-of-
 * interest reasons – only ids, enum values and version numbers.
 */
@Schema({
  collection: 'mentorship_audit_events',
  versionKey: false,
  timestamps: { createdAt: 'recordedAt', updatedAt: false },
})
export class MentorshipAuditEvent {
  @Prop({ required: true, index: true })
  tenantId: string;

  @Prop({ required: true, index: true })
  action: string;

  @Prop({ required: true, index: true })
  actorId: string;

  @Prop({ required: true })
  actorRole: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, index: true, default: null })
  programId: string | null;

  @Prop({ required: true })
  subjectType: string;

  @Prop({ required: true, index: true })
  subjectId: string;

  @Prop({ type: String, default: null })
  requestId: string | null;

  @Prop({ type: String, required: true, default: 'success', enum: ['success', 'failure', 'denied'] })
  outcome: 'success' | 'failure' | 'denied';

  @Prop({ type: String, required: true, default: 'mentorship' })
  targetType: string;

  @Prop({ type: String, default: null })
  targetId: string | null;

  @Prop({ type: String, required: true })
  correlationId: string;

  @Prop({ type: Date, required: true, default: () => new Date(), index: true })
  timestamp: Date;

  @Prop({ required: true })
  integrityHash: string;

  @Prop({ required: true, default: 'GENESIS' })
  previousHash: string;

  /** Dedupe key so retried operations do not write duplicate audit rows. */
  @Prop({ type: String, default: undefined })
  dedupeKey?: string;

  @Prop({ type: Object, default: {} })
  metadata: Record<string, unknown>;

  recordedAt?: Date;
}

export const MentorshipAuditEventSchema = SchemaFactory.createForClass(MentorshipAuditEvent);

MentorshipAuditEventSchema.index(
  { dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
);
MentorshipAuditEventSchema.index({ subjectType: 1, subjectId: 1, timestamp: 1 });
MentorshipAuditEventSchema.index({ tenantId: 1, timestamp: -1 });
MentorshipAuditEventSchema.index({ tenantId: 1, actorId: 1, timestamp: -1 });
MentorshipAuditEventSchema.index({ tenantId: 1, targetType: 1, targetId: 1, timestamp: -1 });
MentorshipAuditEventSchema.index({ tenantId: 1, correlationId: 1 });

// Append-only: refuse in-place edits and deletes at the model layer.
const refuse = function () {
  throw new Error('mentorship_audit_events is append-only');
};
MentorshipAuditEventSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete'],
  { document: false, query: true },
  refuse,
);
MentorshipAuditEventSchema.pre('bulkWrite', refuse);
MentorshipAuditEventSchema.pre('save', function (this: { isNew: boolean }) {
  if (!this.isNew) throw new Error('mentorship_audit_events is append-only');
});
