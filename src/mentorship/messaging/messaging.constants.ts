import { ConfigService } from '@nestjs/config';
import { Role } from '../../common/enums/role.enum';
import { ALLOWED_MIME_TYPES } from '../../worker/upload.constants';

/** Stored thread state. `closed` means the underlying proposal/engagement is no longer active. */
export enum ThreadStatus {
  OPEN = 'open',
  CLOSED = 'closed',
}

/** Why a thread closed. Exposed to participants; never free text. */
export enum ThreadCloseReason {
  PROPOSAL_CLOSED = 'proposal_closed',
  ENGAGEMENT_ENDED = 'engagement_ended',
  /** Accepted proposal without a live engagement: fail closed. */
  SCOPE_MISSING = 'scope_missing',
}

export enum FlagStatus {
  OPEN = 'open',
  ACTIONED = 'actioned',
  DISMISSED = 'dismissed',
}

export enum FlagReason {
  HARASSMENT = 'harassment',
  UNSAFE = 'unsafe',
  SPAM = 'spam',
  PRIVACY = 'privacy',
  OTHER = 'other',
}

export enum FlagSource {
  PARTICIPANT = 'participant',
  HOOK = 'hook',
}

export enum FlagResolution {
  HIDE = 'hide',
  DISMISS = 'dismiss',
}

export const MESSAGING_LIMITS = {
  maxBodyChars: 4000,
  maxAttachments: 3,
  maxAttachmentBytes: 10 * 1024 * 1024,
  maxNoteChars: 500,
  defaultPageSize: 50,
  maxPageSize: 100,
} as const;

/** Attachments reuse the upload pipeline's allow-list (pdf, png, jpeg). */
export const MESSAGING_ATTACHMENT_MIME_TYPES: readonly string[] =
  ALLOWED_MIME_TYPES;

/** Platform roles that may review flagged messages. Nobody else can read content they are not a party to. */
export const MESSAGING_MODERATOR_ROLES: string[] = [Role.ADMIN, Role.MODERATOR];

/** Placeholder service-actor id recorded on flags raised by a moderation hook. */
export const HOOK_REPORTER_PREFIX = 'system:hook:';

export interface MessagingSettings {
  /** Kill switch for sending. Reads stay available so participants keep access to history. */
  sendEnabled: boolean;
  /** After a thread closes, participants can still read it for this many days. */
  readOnlyDays: number;
  /** After a thread closes, message content is purged this many days later. Always >= readOnlyDays. */
  retentionDays: number;
}

function intFrom(raw: unknown, fallback: number, min: number): number {
  const text =
    typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

/**
 * Reads messaging settings from the environment.
 *
 *   MENTORSHIP_MESSAGING_ENABLED            default true
 *   MENTORSHIP_MESSAGING_READ_ONLY_DAYS     default 30,  min 0
 *   MENTORSHIP_MESSAGING_RETENTION_DAYS     default 365, min 1, raised to readOnlyDays if lower
 */
export function loadMessagingSettings(
  config: Pick<ConfigService, 'get'>,
): MessagingSettings {
  const readOnlyDays = intFrom(
    config.get('MENTORSHIP_MESSAGING_READ_ONLY_DAYS'),
    30,
    0,
  );
  const retentionDays = Math.max(
    intFrom(config.get('MENTORSHIP_MESSAGING_RETENTION_DAYS'), 365, 1),
    readOnlyDays,
  );
  return {
    sendEnabled:
      String(config.get('MENTORSHIP_MESSAGING_ENABLED') ?? 'true') !== 'false',
    readOnlyDays,
    retentionDays,
  };
}

export const DAY_MS = 24 * 60 * 60 * 1000;
