/**
 * The single source of truth for what mentorship can send, who may opt out of
 * it, and how a notice is classified. Shared by preferences (MENTOR-102) and
 * delivery (MENTOR-103).
 *
 * Classification is the guard against mandatory notices being mistaken for
 * marketing (and the reverse):
 *  - `mandatory_transactional`: needed to operate the account or keep someone
 *    safe (a payment receipt, a cancelled session). Delivered on its
 *    `mandatoryChannels` whatever the user chose. Never promotional.
 *  - `optional_transactional`: about something the user is doing, but they may
 *    turn it off per channel.
 *  - `marketing`: promotional. Off by default, delivered only after an explicit
 *    opt-in, and never given a mandatory channel.
 */
export enum NoticeCategory {
  APPLICATIONS = 'applications',
  PROPOSALS = 'proposals',
  SESSIONS = 'sessions',
  TASKS = 'tasks',
  PAYMENTS = 'payments',
  SAFETY = 'safety',
  MARKETING = 'marketing',
}

export enum NotificationChannel {
  IN_APP = 'in_app',
  EMAIL = 'email',
  PUSH = 'push',
}

export enum NoticeClass {
  MANDATORY = 'mandatory_transactional',
  OPTIONAL = 'optional_transactional',
  MARKETING = 'marketing',
}

export const SUPPORTED_LOCALES = ['en', 'es', 'fr'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: SupportedLocale = 'en';

export const ALL_CHANNELS: NotificationChannel[] =
  Object.values(NotificationChannel);
export const ALL_CATEGORIES: NoticeCategory[] = Object.values(NoticeCategory);

export interface NoticeDefinition {
  kind: string;
  category: NoticeCategory;
  classification: NoticeClass;
  /** Short plain-language label shown in the mandatory-notice disclosure. */
  label: string;
  /** Delivered on these channels regardless of preferences. Empty unless mandatory. */
  mandatoryChannels: NotificationChannel[];
  /** Skips quiet hours (safety, failed payment). Never true for marketing. */
  urgent: boolean;
}

const BOTH: NotificationChannel[] = [
  NotificationChannel.IN_APP,
  NotificationChannel.EMAIL,
];

function def(
  kind: string,
  category: NoticeCategory,
  classification: NoticeClass,
  label: string,
  opts: { mandatoryChannels?: NotificationChannel[]; urgent?: boolean } = {},
): NoticeDefinition {
  return {
    kind,
    category,
    classification,
    label,
    mandatoryChannels: opts.mandatoryChannels ?? [],
    urgent: opts.urgent ?? false,
  };
}

const C = NoticeCategory;
const K = NoticeClass;

export const NOTICE_CATALOG: readonly NoticeDefinition[] = [
  def(
    'application.decision',
    C.APPLICATIONS,
    K.MANDATORY,
    'The decision on your mentorship application',
    { mandatoryChannels: BOTH },
  ),
  def(
    'application.update',
    C.APPLICATIONS,
    K.OPTIONAL,
    'Status updates on your application',
  ),

  def('proposal.created', C.PROPOSALS, K.OPTIONAL, 'A new mentorship proposal'),
  def('proposal.adjusted', C.PROPOSALS, K.OPTIONAL, 'Changes to a proposal'),
  def('proposal.closed', C.PROPOSALS, K.OPTIONAL, 'A proposal was closed'),
  def(
    'engagement.activated',
    C.PROPOSALS,
    K.MANDATORY,
    'Your mentorship engagement has started',
    { mandatoryChannels: [NotificationChannel.IN_APP] },
  ),

  def('session.scheduled', C.SESSIONS, K.OPTIONAL, 'A session was scheduled'),
  def('session.reminder', C.SESSIONS, K.OPTIONAL, 'Upcoming session reminders'),
  def('session.cancelled', C.SESSIONS, K.MANDATORY, 'A session was cancelled', {
    mandatoryChannels: BOTH,
  }),

  def('task.assigned', C.TASKS, K.OPTIONAL, 'A task was assigned to you'),
  def('task.due_soon', C.TASKS, K.OPTIONAL, 'A task is due soon'),

  def('payment.receipt', C.PAYMENTS, K.MANDATORY, 'Payment receipts', {
    mandatoryChannels: BOTH,
  }),
  def('payment.refund', C.PAYMENTS, K.MANDATORY, 'Refund confirmations', {
    mandatoryChannels: BOTH,
  }),
  def('payment.failed', C.PAYMENTS, K.MANDATORY, 'A payment failed', {
    mandatoryChannels: BOTH,
    urgent: true,
  }),

  def(
    'safety.case_update',
    C.SAFETY,
    K.MANDATORY,
    'Updates on a safety report you made',
    { mandatoryChannels: BOTH, urgent: true },
  ),
  def(
    'safety.alert',
    C.SAFETY,
    K.MANDATORY,
    'Safety alerts about your mentorship',
    { mandatoryChannels: BOTH, urgent: true },
  ),

  def('marketing.digest', C.MARKETING, K.MARKETING, 'Mentorship news and tips'),
  def('marketing.promotion', C.MARKETING, K.MARKETING, 'Offers and promotions'),
];

const BY_KIND = new Map(NOTICE_CATALOG.map((d) => [d.kind, d]));

export function getNoticeDefinition(
  kind: string,
): NoticeDefinition | undefined {
  return BY_KIND.get(kind);
}

/** Channels the user cannot turn off for a category, because a mandatory notice in it uses them. */
export function lockedChannels(
  category: NoticeCategory,
): NotificationChannel[] {
  const out = new Set<NotificationChannel>();
  for (const d of NOTICE_CATALOG) {
    if (d.category === category && d.classification === NoticeClass.MANDATORY) {
      d.mandatoryChannels.forEach((c) => out.add(c));
    }
  }
  return ALL_CHANNELS.filter((c) => out.has(c));
}

export function mandatoryNotices(category: NoticeCategory): NoticeDefinition[] {
  return NOTICE_CATALOG.filter(
    (d) =>
      d.category === category && d.classification === NoticeClass.MANDATORY,
  );
}

export function mandatoryNoticesLockingChannel(
  category: NoticeCategory,
  channel: NotificationChannel,
): string[] {
  return mandatoryNotices(category)
    .filter((d) => d.mandatoryChannels.includes(channel))
    .map((d) => d.kind);
}
