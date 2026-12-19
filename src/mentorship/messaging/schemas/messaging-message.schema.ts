import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MessagingMessageDocument = HydratedDocument<MessagingMessage>;

/**
 * A reference to an already-scanned upload. Only identifiers and display
 * metadata are stored: no storage key, path or URL ever lands on a message,
 * so a message can never be used to reach bytes the sender does not own.
 */
@Schema({ _id: false })
export class MessageAttachmentRef {
  @Prop({ required: true })
  uploadId!: string;

  /** Sanitized filename as recorded by the upload pipeline. Display only. */
  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  mimeType!: string;

  @Prop({ required: true })
  sizeBytes!: number;

  @Prop({ required: true })
  sha256!: string;
}
const MessageAttachmentRefSchema =
  SchemaFactory.createForClass(MessageAttachmentRef);

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'mentorship_messages',
})
export class MessagingMessage {
  @Prop({ required: true })
  threadId!: string;

  /** Stable ordering key within a thread. Never reused, never reordered. */
  @Prop({ required: true })
  seq!: number;

  @Prop({ required: true })
  senderId!: string;

  /** Client-chosen idempotency key, unique per (thread, sender). */
  @Prop({ required: true })
  clientMessageId!: string;

  /** Detects a reused key with a different payload. Not reversible to content. */
  @Prop({ required: true })
  payloadHash!: string;

  /** Plain text. Clients must render it as text, never as markup. */
  @Prop({ type: String, default: '' })
  body!: string;

  @Prop({ type: [MessageAttachmentRefSchema], default: [] })
  attachments!: MessageAttachmentRef[];

  @Prop({ default: false })
  flagged!: boolean;

  /** Hidden by a moderator: participants see a tombstone, evidence is kept until retention. */
  @Prop({ default: false })
  hidden!: boolean;

  @Prop({ type: Date, default: null })
  hiddenAt!: Date | null;

  @Prop({ type: String, default: null })
  hiddenBy!: string | null;

  createdAt?: Date;
}

export const MessagingMessageSchema =
  SchemaFactory.createForClass(MessagingMessage);

MessagingMessageSchema.index({ threadId: 1, seq: 1 }, { unique: true });
MessagingMessageSchema.index(
  { threadId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true },
);
