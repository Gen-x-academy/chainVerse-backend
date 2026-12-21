import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '../notification-preferences/notice-catalog';

export enum OutboxStatus {
  PENDING = 'pending',
  /** Claimed by a dispatcher with a lease. */
  DISPATCHING = 'dispatching',
  SENT = 'sent',
  /** Deliberately not sent (opted out, channel unavailable, email unverified). Terminal unless requeued. */
  SUPPRESSED = 'suppressed',
  /** Gave up: retries exhausted, permanent failure, or an unknown outcome on an at-most-once channel. */
  DEAD = 'dead',
}

/**
 * What happens when we cannot tell whether a send reached the provider
 * (the worker died mid-send, or the provider call timed out).
 *  - `retry`: safe because the channel de-duplicates (in-app upserts on the dedupe key).
 *  - `dead_letter`: do not risk a duplicate; a human decides (email has no idempotency key).
 */
export const UNKNOWN_OUTCOME_POLICY: Record<
  NotificationChannel,
  'retry' | 'dead_letter'
> = {
  [NotificationChannel.IN_APP]: 'retry',
  [NotificationChannel.EMAIL]: 'dead_letter',
  [NotificationChannel.PUSH]: 'dead_letter',
};

/** Channels this module creates rows for. Push has no provider yet. */
export const OUTBOX_CHANNELS: NotificationChannel[] = [
  NotificationChannel.IN_APP,
  NotificationChannel.EMAIL,
];

export interface OutboxSettings {
  enqueueEnabled: boolean;
  dispatchEnabled: boolean;
  maxAttempts: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  leaseMs: number;
  batchSize: number;
}

function intFrom(raw: unknown, fallback: number, min: number): number {
  const text =
    typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

/**
 * MENTORSHIP_NOTIFICATIONS_ENQUEUE_ENABLED   default true
 * MENTORSHIP_NOTIFICATIONS_DISPATCH_ENABLED  default true
 * MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS      default 6
 */
export function loadOutboxSettings(
  config: Pick<ConfigService, 'get'>,
): OutboxSettings {
  const flag = (k: string) => String(config.get(k) ?? 'true') !== 'false';
  return {
    enqueueEnabled: flag('MENTORSHIP_NOTIFICATIONS_ENQUEUE_ENABLED'),
    dispatchEnabled: flag('MENTORSHIP_NOTIFICATIONS_DISPATCH_ENABLED'),
    maxAttempts: intFrom(
      config.get('MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS'),
      6,
      1,
    ),
    baseBackoffMs: 30_000,
    maxBackoffMs: 60 * 60_000,
    leaseMs: 2 * 60_000,
    batchSize: 25,
  };
}

/** Exponential backoff with +/-20% jitter. `random` is injectable for tests. */
export function backoffMs(
  attempt: number,
  s: Pick<OutboxSettings, 'baseBackoffMs' | 'maxBackoffMs'>,
  random = Math.random,
): number {
  const raw = Math.min(
    s.baseBackoffMs * 2 ** Math.max(0, attempt - 1),
    s.maxBackoffMs,
  );
  return Math.round(raw * (0.8 + random() * 0.4));
}
