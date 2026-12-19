import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { EmailService } from '../../email/email.service';
import {
  Notification,
  NotificationDocument,
} from '../../notification/schemas/notification.schema';
import {
  Student,
  StudentDocument,
} from '../../student-auth/schemas/student.schema';
import { Tutor, TutorDocument } from '../../tutor/schemas/tutor.schema';
import { NotificationChannel } from '../notification-preferences/notice-catalog';

/** Injection token for the list of registered `ChannelAdapter`s. */
export const CHANNEL_ADAPTERS = 'MENTORSHIP_NOTIFICATION_CHANNEL_ADAPTERS';

export type DeliveryErrorKind =
  /** Known not to have been delivered; safe to try again. */
  | 'retryable'
  /** Will never work (bad address, rejected). Do not retry. */
  | 'permanent'
  /** May or may not have been delivered. The channel policy decides. */
  | 'unknown_outcome';

/** Failure with a machine code only. Never carry provider text: it can contain addresses. */
export class DeliveryError extends Error {
  constructor(
    readonly code: string,
    readonly kind: DeliveryErrorKind,
  ) {
    super(code);
    this.name = 'DeliveryError';
  }
}

export interface OutboundMessage {
  dedupeKey: string;
  kind: string;
  recipientId: string;
  title: string;
  body: string;
  refs: Record<string, string>;
  /** Present only for channels that need an address. */
  to?: string;
}

export interface ChannelAdapter {
  readonly channel: NotificationChannel;
  /** True when the channel needs a destination address looked up for the recipient. */
  readonly needsAddress: boolean;
  /** False when the provider is not configured. Rows are then suppressed, not marked sent. */
  isAvailable(): boolean;
  send(message: OutboundMessage): Promise<void>;
}

/**
 * In-app: an upsert on the dedupe key, so it is exactly-once even if a row is
 * sent twice. The key goes in the filter and only sub-paths are set on insert
 * (setting the whole `metadata` object alongside a `metadata.*` filter is a
 * MongoDB path conflict).
 */
@Injectable()
export class InAppChannelAdapter implements ChannelAdapter {
  readonly channel = NotificationChannel.IN_APP;
  readonly needsAddress = false;

  constructor(
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
  ) {}

  isAvailable(): boolean {
    return true;
  }

  async send(m: OutboundMessage): Promise<void> {
    const setOnInsert: Record<string, unknown> = {
      userId: m.recipientId,
      title: m.title,
      message: m.body,
      type: 'mentorship',
      isRead: false,
      'metadata.kind': m.kind,
    };
    for (const [k, v] of Object.entries(m.refs))
      setOnInsert[`metadata.${k}`] = v;
    try {
      await this.notifications
        .updateOne(
          { userId: m.recipientId, 'metadata.dedupeKey': m.dedupeKey },
          { $setOnInsert: setOnInsert },
          { upsert: true },
        )
        .exec();
    } catch {
      throw new DeliveryError('IN_APP_WRITE_FAILED', 'retryable');
    }
  }
}

/** Errors where no connection was ever made: nothing can have been delivered. */
const NEVER_CONNECTED = new Set([
  'ECONNECTION',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EDNS',
  'EAUTH',
]);

/**
 * Email. `EmailService.send` resolves without sending when SMTP is not
 * configured, which would look like success, so availability is checked with
 * the same configuration keys first. Email has no idempotency key, so an
 * ambiguous failure (timeout, reset, anything unrecognised) is reported as an
 * unknown outcome and the dispatcher dead-letters it rather than risk a duplicate.
 */
@Injectable()
export class EmailChannelAdapter implements ChannelAdapter {
  readonly channel = NotificationChannel.EMAIL;
  readonly needsAddress = true;

  constructor(
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  isAvailable(): boolean {
    return Boolean(
      this.config.get('smtp.host') &&
      this.config.get('smtp.port') &&
      this.config.get('email.user') &&
      this.config.get('email.pass'),
    );
  }

  async send(m: OutboundMessage): Promise<void> {
    if (!m.to) throw new DeliveryError('NO_ADDRESS', 'permanent');
    try {
      await this.email.send(m.to, m.title, m.body);
    } catch (err) {
      throw classifyEmailError(err);
    }
  }
}

export function classifyEmailError(err: unknown): DeliveryError {
  const e = err as { code?: unknown; responseCode?: unknown };
  const code = typeof e?.code === 'string' ? e.code : '';
  const response = typeof e?.responseCode === 'number' ? e.responseCode : 0;
  if (response >= 500 && response < 600)
    return new DeliveryError('SMTP_REJECTED', 'permanent');
  if (response >= 400 && response < 500)
    return new DeliveryError('SMTP_TEMPORARY', 'retryable');
  if (NEVER_CONNECTED.has(code))
    return new DeliveryError('SMTP_UNREACHABLE', 'retryable');
  return new DeliveryError('SMTP_UNKNOWN_OUTCOME', 'unknown_outcome');
}

export interface RecipientContact {
  email: string;
  emailVerified: boolean;
}

/** Looks up a user's address. Replaceable so tests, or a future user service, can supply it. */
export abstract class RecipientDirectory {
  abstract find(userId: string): Promise<RecipientContact | null>;
}

@Injectable()
export class MongoRecipientDirectory extends RecipientDirectory {
  constructor(
    @InjectModel(Student.name)
    private readonly students: Model<StudentDocument>,
    @InjectModel(Tutor.name) private readonly tutors: Model<TutorDocument>,
  ) {
    super();
  }

  async find(userId: string): Promise<RecipientContact | null> {
    if (!isValidObjectId(userId)) return null;
    const pick = (
      d: { email?: string; emailVerified?: boolean } | null,
    ): RecipientContact | null =>
      d?.email
        ? { email: d.email, emailVerified: d.emailVerified === true }
        : null;
    const student = await this.students
      .findById(userId)
      .select('email emailVerified')
      .lean<{ email?: string; emailVerified?: boolean }>()
      .exec();
    if (student) return pick(student);
    const tutor = await this.tutors
      .findById(userId)
      .select('email emailVerified')
      .lean<{ email?: string; emailVerified?: boolean }>()
      .exec();
    return pick(tutor);
  }
}
