import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { ThreadCloseReason, ThreadStatus } from '../messaging.constants';

export type MessagingThreadDocument = HydratedDocument<MessagingThread>;

/**
 * One conversation per proposal. When the proposal activates into an
 * engagement the same thread continues (`engagementId` is filled in), so
 * history is never split.
 *
 * Membership and writability are NOT trusted from this document: they are
 * re-derived from the proposal/engagement on every request. The stored
 * `status` exists for listing, retention and the sweeper.
 */
@Schema({ timestamps: true, collection: 'mentorship_message_threads' })
export class MessagingThread {
  @Prop({ required: true, unique: true })
  proposalId!: string;

  @Prop({ type: String, default: null })
  engagementId!: string | null;

  @Prop({ required: true, index: true })
  mentorId!: string;

  @Prop({ required: true, index: true })
  menteeId!: string;

  @Prop({ required: true })
  programId!: string;

  @Prop({
    type: String,
    enum: Object.values(ThreadStatus),
    default: ThreadStatus.OPEN,
  })
  status!: ThreadStatus;

  @Prop({ type: String, enum: Object.values(ThreadCloseReason), default: null })
  closedReason!: ThreadCloseReason | null;

  /** When the underlying scope closed (not when we noticed). Anchors the read-only window and retention. */
  @Prop({ type: Date, default: null })
  closedAt!: Date | null;

  /** Content is purged once this passes. Set together with `closedAt`. */
  @Prop({ type: Date, default: null })
  retentionUntil!: Date | null;

  @Prop({ type: Date, default: null })
  purgedAt!: Date | null;

  /** Highest sequence number handed out. Sequences are monotonic and may have gaps after a crash. */
  @Prop({ type: Number, default: 0 })
  lastSeq!: number;

  @Prop({ type: Date, default: null })
  lastMessageAt!: Date | null;

  /** Sweeper bookkeeping so every open thread is revisited, not just the oldest-updated. */
  @Prop({ type: Date, default: null })
  lastReconciledAt!: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const MessagingThreadSchema =
  SchemaFactory.createForClass(MessagingThread);

MessagingThreadSchema.index({ status: 1, lastReconciledAt: 1 });
MessagingThreadSchema.index({ status: 1, retentionUntil: 1, purgedAt: 1 });
MessagingThreadSchema.index({ mentorId: 1, lastMessageAt: -1 });
MessagingThreadSchema.index({ menteeId: 1, lastMessageAt: -1 });
