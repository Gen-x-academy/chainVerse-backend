import {
  NoticeClass,
  NotificationChannel,
  SupportedLocale,
  DEFAULT_LOCALE,
  getNoticeDefinition,
} from '../notification-preferences/notice-catalog';

/**
 * Notification templates. Safe by construction:
 *  - Only allow-listed parameters can be substituted.
 *  - Every parameter value must come from a closed set defined here, so no
 *    free text (names, message content, user input) can ever enter a template.
 *  - The rendered text is plain text. Clients and the email adapter must not
 *    treat it as markup.
 */
interface LocaleCopy {
  title: string;
  body: string;
}

interface TemplateSpec {
  /** Parameter name to the closed set of values it may take, with the localized wording. */
  params?: Record<string, Record<string, Record<SupportedLocale, string>>>;
  copy: Record<SupportedLocale, LocaleCopy>;
}

const FOOTER: Record<
  'optional' | 'required',
  Record<SupportedLocale, string>
> = {
  optional: {
    en: 'You can choose which mentorship notifications you receive in your notification settings.',
    es: 'Puedes elegir qué notificaciones de mentoría recibes en tu configuración de notificaciones.',
    fr: 'Vous pouvez choisir les notifications de mentorat que vous recevez dans vos paramètres de notification.',
  },
  required: {
    en: 'This message is required for your mentorship and cannot be turned off.',
    es: 'Este mensaje es necesario para tu mentoría y no se puede desactivar.',
    fr: 'Ce message est nécessaire pour votre mentorat et ne peut pas être désactivé.',
  },
};

export const TEMPLATES: Record<string, TemplateSpec> = {
  'proposal.created': {
    copy: {
      en: {
        title: 'New mentorship proposal',
        body: 'You have a new mentorship proposal waiting for your review.',
      },
      es: {
        title: 'Nueva propuesta de mentoría',
        body: 'Tienes una nueva propuesta de mentoría pendiente de tu revisión.',
      },
      fr: {
        title: 'Nouvelle proposition de mentorat',
        body: 'Vous avez une nouvelle proposition de mentorat à examiner.',
      },
    },
  },
  'proposal.adjusted': {
    copy: {
      en: {
        title: 'Mentorship proposal updated',
        body: 'The terms of a mentorship proposal were changed. Please review the latest version.',
      },
      es: {
        title: 'Propuesta de mentoría actualizada',
        body: 'Se modificaron los términos de una propuesta de mentoría. Revisa la versión más reciente.',
      },
      fr: {
        title: 'Proposition de mentorat mise à jour',
        body: "Les conditions d'une proposition de mentorat ont changé. Veuillez consulter la dernière version.",
      },
    },
  },
  'proposal.closed': {
    params: {
      status: {
        rejected: { en: 'declined', es: 'rechazada', fr: 'refusée' },
        withdrawn: { en: 'withdrawn', es: 'retirada', fr: 'retirée' },
        expired: { en: 'expired', es: 'vencida', fr: 'expirée' },
        superseded: {
          en: 'replaced by a newer proposal',
          es: 'reemplazada por una propuesta más reciente',
          fr: 'remplacée par une proposition plus récente',
        },
      },
    },
    copy: {
      en: {
        title: 'Mentorship proposal closed',
        body: 'A mentorship proposal is now closed: {{status}}.',
      },
      es: {
        title: 'Propuesta de mentoría cerrada',
        body: 'Una propuesta de mentoría se ha cerrado: {{status}}.',
      },
      fr: {
        title: 'Proposition de mentorat clôturée',
        body: 'Une proposition de mentorat est maintenant clôturée : {{status}}.',
      },
    },
  },
  'engagement.activated': {
    copy: {
      en: {
        title: 'Your mentorship has started',
        body: 'Your mentorship engagement is now active. You can start working together.',
      },
      es: {
        title: 'Tu mentoría ha comenzado',
        body: 'Tu mentoría ya está activa. Ya pueden empezar a trabajar juntos.',
      },
      fr: {
        title: 'Votre mentorat a commencé',
        body: 'Votre mentorat est maintenant actif. Vous pouvez commencer à travailler ensemble.',
      },
    },
  },
};

/** Own-property check. `in` would also match inherited keys such as `constructor` and `__proto__`. */
const own = (o: object | undefined, k: string): boolean =>
  o !== undefined && Object.keys(o).includes(k);

export class TemplateError extends Error {
  constructor(
    readonly code: 'UNKNOWN_TEMPLATE' | 'BAD_PARAM' | 'UNRESOLVED_PLACEHOLDER',
  ) {
    super(code);
    this.name = 'TemplateError';
  }
}

export type TemplateParams = Record<string, string>;

/** Throws TemplateError unless every param is allow-listed with an allowed value, and every required one is present. */
export function validateParams(kind: string, params: TemplateParams): void {
  const spec = TEMPLATES[kind];
  if (!spec) throw new TemplateError('UNKNOWN_TEMPLATE');
  const allowed = spec.params ?? {};
  for (const [name, value] of Object.entries(params)) {
    if (
      !own(allowed, name) ||
      typeof value !== 'string' ||
      !own(allowed[name], value)
    )
      throw new TemplateError('BAD_PARAM');
  }
  for (const name of Object.keys(allowed)) {
    if (!own(params, name)) throw new TemplateError('BAD_PARAM');
  }
}

export interface RenderedMessage {
  locale: SupportedLocale;
  title: string;
  /** Plain text. Includes the footer for the email channel. */
  body: string;
}

export function renderTemplate(
  kind: string,
  requestedLocale: string | undefined,
  params: TemplateParams,
  channel: NotificationChannel,
): RenderedMessage {
  validateParams(kind, params);
  const spec = TEMPLATES[kind];
  const locale = (
    requestedLocale && own(spec.copy, requestedLocale)
      ? requestedLocale
      : DEFAULT_LOCALE
  ) as SupportedLocale;
  const copy = spec.copy[locale];

  const fill = (text: string) =>
    text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => {
      const table = own(spec.params, name) ? spec.params?.[name] : undefined;
      const value =
        table && own(table, params[name])
          ? table[params[name]][locale]
          : undefined;
      if (value === undefined)
        throw new TemplateError('UNRESOLVED_PLACEHOLDER');
      return value;
    });
  const title = fill(copy.title);
  let body = fill(copy.body);
  if (/\{\{|\}\}/.test(title + body))
    throw new TemplateError('UNRESOLVED_PLACEHOLDER');

  if (channel === NotificationChannel.EMAIL) {
    const required =
      getNoticeDefinition(kind)?.classification === NoticeClass.MANDATORY;
    body = `${body}\n\n${FOOTER[required ? 'required' : 'optional'][locale]}`;
  }
  return { locale, title, body };
}
