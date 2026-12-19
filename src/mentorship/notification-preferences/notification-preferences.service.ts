import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  BusinessRuleException,
  ErrorCode,
  ForbiddenDomainException,
  ResourceConflictException,
  ValidationDomainException,
} from '../../common/errors';
import { isDuplicateKeyError } from '../mentorship.errors';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import type {
  HistoryQueryDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification-preferences.dto';
import {
  ALL_CATEGORIES,
  ALL_CHANNELS,
  NOTICE_CATALOG,
  NoticeCategory,
  NoticeClass,
  NotificationChannel,
  getNoticeDefinition,
  lockedChannels,
  mandatoryNotices,
  SupportedLocale,
} from './notice-catalog';
import {
  PreferenceChange,
  PreferenceState,
  applyPatch,
  defaultPreferences,
  diffPreferences,
  findLockViolations,
  normalizeStored,
} from './preferences.logic';
import { isInQuietHours, quietHoursEnd } from './quiet-hours';
import {
  NotificationPreference,
  NotificationPreferenceDocument,
  PREFERENCE_HISTORY_LIMIT,
  PreferenceHistoryEntry,
} from './schemas/notification-preference.schema';

const MAX_WRITE_ATTEMPTS = 4;

type StoredRecord = Partial<PreferenceState> & {
  userId: string;
  version: number;
  history?: PreferenceHistoryEntry[];
  updatedAt?: Date;
};

export interface PreferencesView extends PreferenceState {
  version: number;
  updatedAt: Date | null;
  /** Per category and channel: whether it is on, and whether it is locked on by a mandatory notice. */
  effective: Record<
    NoticeCategory,
    Record<NotificationChannel, { enabled: boolean; locked: boolean }>
  >;
}

export interface DeliveryDecision {
  /** Send now on these channels. */
  channels: NotificationChannel[];
  /** Hold until quiet hours end, then send. Never dropped. */
  deferred: { channels: NotificationChannel[]; until: Date } | null;
  /** Not sent, with the reason. Safe to log. */
  suppressed: Array<{ channel: NotificationChannel; reason: 'user_opt_out' }>;
  locale: SupportedLocale;
}

/**
 * MENTOR-102: per-user notification preferences.
 *
 * Only the authenticated user's own preferences are reachable (no user id is
 * ever taken from the request). Reads never write. Updates are partial and
 * absolute, so a retry changes nothing and records nothing. Each real change
 * bumps `version` and appends to the user's history inside the same atomic
 * update.
 */
@Injectable()
export class NotificationPreferencesService {
  constructor(
    @InjectModel(NotificationPreference.name)
    private readonly prefs: Model<NotificationPreferenceDocument>,
    private readonly telemetry: MentorshipTelemetry,
  ) {}

  /** What exists, what is mandatory and why. Static, so clients can render the disclosure. */
  getCatalog() {
    return {
      locales: ['en', 'es', 'fr'],
      channels: ALL_CHANNELS,
      categories: ALL_CATEGORIES.map((category) => ({
        category,
        marketing: category === NoticeCategory.MARKETING,
        defaultEnabled: defaultPreferences().categories[category],
        lockedChannels: lockedChannels(category),
        mandatoryNotices: mandatoryNotices(category).map((d) => ({
          kind: d.kind,
          label: d.label,
          channels: d.mandatoryChannels,
          urgent: d.urgent,
        })),
        notices: NOTICE_CATALOG.filter((d) => d.category === category).map(
          (d) => ({
            kind: d.kind,
            label: d.label,
            classification: d.classification,
          }),
        ),
      })),
      disclosure:
        'Some transactional messages are required to run your mentorship, such as payment receipts, cancelled sessions and safety alerts. They are sent on the channels marked locked and are not marketing. Marketing messages are off unless you turn them on.',
    };
  }

  async get(userId: string): Promise<PreferencesView> {
    this.assertIdentity(userId);
    const stored = await this.load(userId);
    return this.toView(
      normalizeStored(stored),
      stored?.version ?? 0,
      stored?.updatedAt ?? null,
    );
  }

  async update(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<{ preferences: PreferencesView; changed: boolean }> {
    this.assertIdentity(userId);

    const violations = findLockViolations(dto);
    if (violations.length > 0) {
      this.telemetry.count('mentorship_notification_prefs_rejected_total', {
        reason: 'mandatory_locked',
      });
      throw new BusinessRuleException(
        'A mandatory notice needs one of the channels you tried to turn off',
        ErrorCode.MENTOR_PREF_MANDATORY_LOCKED,
        { locked: violations },
      );
    }

    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
      const stored = await this.load(userId);
      const version = stored?.version ?? 0;
      if (
        dto.expectedVersion !== undefined &&
        dto.expectedVersion !== version
      ) {
        throw this.versionConflict(version);
      }

      const current = normalizeStored(stored);
      const next = applyPatch(current, dto);
      if (
        next.quietHours.enabled &&
        next.quietHours.start === next.quietHours.end
      ) {
        throw new ValidationDomainException(
          'Quiet hours start and end must be different times',
        );
      }
      const changes = diffPreferences(current, next);
      if (changes.length === 0) {
        this.telemetry.count('mentorship_notification_prefs_updates_total', {
          outcome: 'noop',
        });
        return {
          preferences: this.toView(current, version, stored?.updatedAt ?? null),
          changed: false,
        };
      }

      const applied = await this.tryWrite(
        userId,
        version,
        !stored,
        next,
        changes,
      );
      if (applied) {
        this.telemetry.count('mentorship_notification_prefs_updates_total', {
          outcome: 'changed',
        });
        this.telemetry.event('mentorship.notification_preferences.changed', {
          userId,
          version: applied.version,
          paths: changes.map((c) => c.path),
        });
        return {
          preferences: this.toView(
            normalizeStored(applied),
            applied.version,
            applied.updatedAt ?? null,
          ),
          changed: true,
        };
      }
      // Lost a race. Loop: re-read and re-derive; an identical retry now diffs to nothing.
    }
    this.telemetry.count('mentorship_notification_prefs_rejected_total', {
      reason: 'contention',
    });
    throw this.versionConflict(null);
  }

  async history(userId: string, query: HistoryQueryDto) {
    this.assertIdentity(userId);
    const stored = await this.load(userId);
    const items = [...(stored?.history ?? [])]
      .reverse()
      .slice(0, query.limit ?? 50);
    return { items };
  }

  /**
   * Decides, right now, how a notice may be delivered to a user. Reads the
   * stored preferences on every call (no cache), so a change applies to the
   * very next send, including notices already waiting in an outbox.
   */
  async resolveDelivery(
    userId: string,
    kind: string,
    now: Date = new Date(),
  ): Promise<DeliveryDecision> {
    const def = getNoticeDefinition(kind);
    if (!def) throw new Error(`Unknown notice kind: ${kind}`);
    const prefs = normalizeStored(await this.load(userId));

    const channels: NotificationChannel[] = [];
    const heldBack: NotificationChannel[] = [];
    const suppressed: DeliveryDecision['suppressed'] = [];
    const quiet =
      prefs.quietHours.enabled &&
      !def.urgent &&
      isInQuietHours(
        now,
        prefs.timezone,
        prefs.quietHours.start,
        prefs.quietHours.end,
      );

    for (const ch of ALL_CHANNELS) {
      const required =
        def.classification === NoticeClass.MANDATORY &&
        def.mandatoryChannels.includes(ch);
      const wanted = required || prefs.categories[def.category][ch] === true;
      if (!wanted) {
        suppressed.push({ channel: ch, reason: 'user_opt_out' });
      } else if (quiet && ch !== NotificationChannel.IN_APP) {
        heldBack.push(ch);
      } else {
        channels.push(ch);
      }
    }
    return {
      channels,
      deferred: heldBack.length
        ? {
            channels: heldBack,
            until: quietHoursEnd(now, prefs.timezone, prefs.quietHours.end),
          }
        : null,
      suppressed,
      locale: prefs.locale,
    };
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private assertIdentity(userId: string): void {
    if (typeof userId !== 'string' || userId.length === 0) {
      throw new ForbiddenDomainException(
        'Authentication required',
        ErrorCode.MENTOR_ACCESS_DENIED,
      );
    }
  }

  private load(userId: string): Promise<StoredRecord | null> {
    return this.prefs.findOne({ userId }).lean<StoredRecord>().exec();
  }

  private async tryWrite(
    userId: string,
    fromVersion: number,
    firstWrite: boolean,
    next: PreferenceState,
    changes: PreferenceChange[],
  ): Promise<StoredRecord | null> {
    const entry: PreferenceHistoryEntry = {
      version: fromVersion + 1,
      at: new Date(),
      actorId: userId,
      changes,
    };
    try {
      return await this.prefs
        .findOneAndUpdate(
          { userId, version: fromVersion },
          {
            $set: {
              locale: next.locale,
              timezone: next.timezone,
              quietHours: next.quietHours,
              categories: next.categories,
            },
            $inc: { version: 1 },
            $push: {
              history: { $each: [entry], $slice: -PREFERENCE_HISTORY_LIMIT },
            },
          },
          { new: true, upsert: firstWrite },
        )
        .lean<StoredRecord>()
        .exec();
    } catch (err) {
      // First write raced another first write on the unique userId index.
      if (isDuplicateKeyError(err)) return null;
      throw err;
    }
  }

  private versionConflict(current: number | null) {
    this.telemetry.count('mentorship_notification_prefs_rejected_total', {
      reason: 'version_conflict',
    });
    return new ResourceConflictException(
      'Your preferences changed in the meantime. Reload them and try again.',
      ErrorCode.MENTOR_PREF_VERSION_CONFLICT,
      current === null ? undefined : { currentVersion: current },
    );
  }

  private toView(
    state: PreferenceState,
    version: number,
    updatedAt: Date | null,
  ): PreferencesView {
    const effective = {} as PreferencesView['effective'];
    for (const c of ALL_CATEGORIES) {
      const locked = lockedChannels(c);
      effective[c] = {} as PreferencesView['effective'][NoticeCategory];
      for (const ch of ALL_CHANNELS) {
        const isLocked = locked.includes(ch);
        effective[c][ch] = {
          enabled: isLocked || state.categories[c][ch],
          locked: isLocked,
        };
      }
    }
    return { ...state, version, updatedAt, effective };
  }
}
