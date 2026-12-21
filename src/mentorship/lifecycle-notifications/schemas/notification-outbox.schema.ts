import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes } from 'mongoose';
import { NotificationChannel } from '../../notification-preferences/notice-catalog';
import { OutboxStatus } from '../outbox.constants';

export type NotificationOutboxDocument = HydratedDocument<NotificationOutbox>;

/**
 * One row per (event, recipient, channel). The unique `dedupeKey` is what
 * makes "each event sends at most once per channel" true even when the same
 * domain event is processed twice.
 *
 * Nothing sensitive is stored: `params` are values from a closed set,
 * `refs` are ids, and failures keep a machine code only (never a provider
 * message, which can contain addresses).
 */
@Schema({ timestamps: true, collection: 'mentorship_notification_outbox' })
export class NotificationOutbox {
  /** `${eventKey}:${recipientId}:${channel}`. */
  @Prop({ required: true, unique: true })
  dedupeKey!: string;

  @Prop({ required: true })
  kind!: string;

  @Prop({ required: true, index: true })
  recipientId!: string;

  @Prop({
    type: String,
    enum: Object.values(NotificationChannel),
    required: true,
  })
  channel!: NotificationChannel;

  @Prop({ type: SchemaTypes.Mixed, default: {} })
  params!: Record<string, string>;

  /** Ids for client deep links (proposalId, engagementId, programId). Never displayed. */
  @Prop({ type: SchemaTypes.Mixed, default: {} })
  refs!: Record<string, string>;

  @Prop({
    type: String,
    enum: Object.values(OutboxStatus),
    default: OutboxStatus.PENDING,
  })
  status!: OutboxStatus;

  @Prop({ type: Number, default: 0 })
  attempts!: number;

  @Prop({ type: Date, required: true })
  nextAttemptAt!: Date;

  @Prop({ type: Date, default: null })
  lockedUntil!: Date | null;

  @Prop({ type: String, default: null })
  lockOwner!: string | null;

  /** Set just before the provider call. A lease that expires with this set means the outcome is unknown. */
  @Prop({ type: Date, default: null })
  sendStartedAt!: Date | null;

  @Prop({ type: Date, default: null })
  sentAt!: Date | null;

  /** Machine code for the last failure, deferral or suppression. Safe to log. */
  @Prop({ type: String, default: null })
  lastCode!: string | null;

  @Prop({ type: Number, default: 0 })
  requeueCount!: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const NotificationOutboxSchema =
  SchemaFactory.createForClass(NotificationOutbox);

NotificationOutboxSchema.index({ status: 1, nextAttemptAt: 1 });
NotificationOutboxSchema.index({ status: 1, lockedUntil: 1 });
