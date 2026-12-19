import {
  ALL_CATEGORIES,
  ALL_CHANNELS,
  DEFAULT_LOCALE,
  NoticeCategory,
  NotificationChannel,
  lockedChannels,
  mandatoryNoticesLockingChannel,
  SupportedLocale,
} from './notice-catalog';

export type ChannelToggles = Record<NotificationChannel, boolean>;

export interface QuietHoursSettings {
  enabled: boolean;
  /** Local "HH:mm" in `timezone`. May wrap midnight. */
  start: string;
  end: string;
}

export interface PreferenceState {
  locale: SupportedLocale;
  /** IANA zone used for quiet hours. */
  timezone: string;
  quietHours: QuietHoursSettings;
  categories: Record<NoticeCategory, ChannelToggles>;
}

export interface PreferencePatch {
  locale?: SupportedLocale;
  timezone?: string;
  quietHours?: Partial<QuietHoursSettings>;
  categories?: Partial<Record<NoticeCategory, Partial<ChannelToggles>>>;
}

export interface PreferenceChange {
  path: string;
  from: unknown;
  to: unknown;
}

export interface LockViolation {
  category: NoticeCategory;
  channel: NotificationChannel;
  notices: string[];
}

/**
 * Defaults: in-app and email on for every non-marketing category, push off,
 * all marketing off. Marketing is opt-in, never opt-out.
 */
export function defaultPreferences(): PreferenceState {
  const categories = {} as Record<NoticeCategory, ChannelToggles>;
  for (const c of ALL_CATEGORIES) {
    const marketing = c === NoticeCategory.MARKETING;
    categories[c] = {
      [NotificationChannel.IN_APP]: !marketing,
      [NotificationChannel.EMAIL]: !marketing,
      [NotificationChannel.PUSH]: false,
    };
  }
  return {
    locale: DEFAULT_LOCALE,
    timezone: 'UTC',
    quietHours: { enabled: false, start: '22:00', end: '07:00' },
    categories,
  };
}

/** Merges a stored (possibly older or partial) document over the defaults. */
export function normalizeStored(
  stored: Partial<PreferenceState> | null | undefined,
): PreferenceState {
  const base = defaultPreferences();
  if (!stored) return base;
  for (const c of ALL_CATEGORIES) {
    for (const ch of ALL_CHANNELS) {
      const v = stored.categories?.[c]?.[ch];
      if (typeof v === 'boolean') base.categories[c][ch] = v;
    }
  }
  if (stored.locale) base.locale = stored.locale;
  if (stored.timezone) base.timezone = stored.timezone;
  if (stored.quietHours)
    base.quietHours = { ...base.quietHours, ...stored.quietHours };
  return base;
}

export function applyPatch(
  current: PreferenceState,
  patch: PreferencePatch,
): PreferenceState {
  const next: PreferenceState = JSON.parse(
    JSON.stringify(current),
  ) as PreferenceState;
  if (patch.locale) next.locale = patch.locale;
  if (patch.timezone) next.timezone = patch.timezone;
  if (patch.quietHours)
    next.quietHours = {
      ...next.quietHours,
      ...stripUndefined(patch.quietHours),
    };
  for (const c of ALL_CATEGORIES) {
    const p = patch.categories?.[c];
    if (!p) continue;
    for (const ch of ALL_CHANNELS) {
      if (typeof p[ch] === 'boolean') next.categories[c][ch] = p[ch];
    }
  }
  return next;
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as T;
}

/** A patch may not turn off a channel that a mandatory notice in the category relies on. */
export function findLockViolations(patch: PreferencePatch): LockViolation[] {
  const out: LockViolation[] = [];
  for (const c of ALL_CATEGORIES) {
    const p = patch.categories?.[c];
    if (!p) continue;
    const locked = lockedChannels(c);
    for (const ch of locked) {
      if (p[ch] === false) {
        out.push({
          category: c,
          channel: ch,
          notices: mandatoryNoticesLockingChannel(c, ch),
        });
      }
    }
  }
  return out;
}

export function diffPreferences(
  a: PreferenceState,
  b: PreferenceState,
): PreferenceChange[] {
  const changes: PreferenceChange[] = [];
  if (a.locale !== b.locale)
    changes.push({ path: 'locale', from: a.locale, to: b.locale });
  if (a.timezone !== b.timezone)
    changes.push({ path: 'timezone', from: a.timezone, to: b.timezone });
  for (const k of ['enabled', 'start', 'end'] as const) {
    if (a.quietHours[k] !== b.quietHours[k]) {
      changes.push({
        path: `quietHours.${k}`,
        from: a.quietHours[k],
        to: b.quietHours[k],
      });
    }
  }
  for (const c of ALL_CATEGORIES) {
    for (const ch of ALL_CHANNELS) {
      if (a.categories[c][ch] !== b.categories[c][ch]) {
        changes.push({
          path: `categories.${c}.${ch}`,
          from: a.categories[c][ch],
          to: b.categories[c][ch],
        });
      }
    }
  }
  return changes;
}
