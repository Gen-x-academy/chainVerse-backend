import type { MessagingFlag } from './schemas/messaging-flag.schema';
import type { MessagingMessage } from './schemas/messaging-message.schema';
import type { ThreadRecord } from './messaging-access.policy';

type WithId<T> = T & { _id: { toString(): string } };

export interface ThreadView {
  id: string;
  proposalId: string;
  engagementId: string | null;
  programId: string;
  mentorId: string;
  menteeId: string;
  status: string;
  closedReason: string | null;
  closedAt: Date | null;
  lastSeq: number;
  lastMessageAt: Date | null;
  /** Present on single-thread reads, computed live. Lists show the stored status only. */
  writable?: boolean;
  readableUntil?: Date | null;
}

export function toThreadView(
  t: ThreadRecord,
  live?: { writable: boolean; readableUntil: Date | null },
): ThreadView {
  return {
    id: t._id.toString(),
    proposalId: t.proposalId,
    engagementId: t.engagementId ?? null,
    programId: t.programId,
    mentorId: t.mentorId,
    menteeId: t.menteeId,
    status: t.status,
    closedReason: t.closedReason ?? null,
    closedAt: t.closedAt ?? null,
    lastSeq: t.lastSeq,
    lastMessageAt: t.lastMessageAt ?? null,
    ...(live
      ? { writable: live.writable, readableUntil: live.readableUntil }
      : {}),
  };
}

export interface MessageView {
  id: string;
  seq: number;
  senderId: string;
  mine: boolean;
  /** Null when a moderator hid the message. */
  body: string | null;
  hidden: boolean;
  attachments: Array<{
    uploadId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
  }>;
  createdAt: Date | undefined;
}

/** What a participant sees. Hidden messages become tombstones; storage details are never included. */
export function toMessageView(
  m: WithId<MessagingMessage>,
  viewerId: string,
): MessageView {
  return {
    id: m._id.toString(),
    seq: m.seq,
    senderId: m.senderId,
    mine: m.senderId === viewerId,
    body: m.hidden ? null : m.body,
    hidden: m.hidden,
    attachments: m.hidden
      ? []
      : (m.attachments ?? []).map((a) => ({
          uploadId: a.uploadId,
          name: a.name,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
        })),
    createdAt: m.createdAt,
  };
}

export interface FlagReceiptView {
  id: string;
  messageId: string;
  status: string;
  reasonCode: string;
}

export function toFlagReceipt(f: WithId<MessagingFlag>): FlagReceiptView {
  return {
    id: f._id.toString(),
    messageId: f.messageId,
    status: f.status,
    reasonCode: f.reasonCode,
  };
}
