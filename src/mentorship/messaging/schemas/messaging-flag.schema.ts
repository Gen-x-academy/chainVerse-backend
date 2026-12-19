import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  FlagReason,
  FlagResolution,
  FlagSource,
  FlagStatus,
} from '../messaging.constants';

export type MessagingFlagDocument = HydratedDocument<MessagingFlag>;

/** A report or automated flag against one message. Doubles as the moderation audit record. */
@Schema({ timestamps: true, collection: 'mentorship_message_flags' })
export class MessagingFlag {
  @Prop({ required: true, index: true })
  messageId!: string;

  @Prop({ required: true, index: true })
  threadId!: string;

  /** A user id, or `system:hook:<name>` for automated flags. */
  @Prop({ required: true })
  reporterId!: string;

  @Prop({ type: String, enum: Object.values(FlagSource), required: true })
  source!: FlagSource;

  /** Participant reason, or the hook's machine code for automated flags. */
  @Prop({ required: true })
  reasonCode!: string;

  /** Optional reporter note. Cleared when the thread's content is purged. */
  @Prop({ type: String, default: null })
  note!: string | null;

  @Prop({
    type: String,
    enum: Object.values(FlagStatus),
    default: FlagStatus.OPEN,
    index: true,
  })
  status!: FlagStatus;

  @Prop({ type: String, enum: Object.values(FlagResolution), default: null })
  resolution!: FlagResolution | null;

  @Prop({ type: String, enum: Object.values(FlagReason), default: null })
  resolutionReason!: FlagReason | null;

  @Prop({ type: String, default: null })
  reviewedBy!: string | null;

  @Prop({ type: Date, default: null })
  reviewedAt!: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const MessagingFlagSchema = SchemaFactory.createForClass(MessagingFlag);

/** One flag per reporter per message makes a retried report a no-op. */
MessagingFlagSchema.index({ messageId: 1, reporterId: 1 }, { unique: true });
MessagingFlagSchema.index({ status: 1, createdAt: 1 });
