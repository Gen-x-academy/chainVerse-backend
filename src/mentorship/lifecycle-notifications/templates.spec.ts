import {
  NOTICE_CATALOG,
  NoticeClass,
  NotificationChannel,
  SUPPORTED_LOCALES,
  getNoticeDefinition,
} from '../notification-preferences/notice-catalog';
import { classifyEmailError } from './channel-adapters';
import { backoffMs, loadOutboxSettings } from './outbox.constants';
import { TEMPLATES, TemplateError, renderTemplate, validateParams } from './templates';

const PARAMS: Record<string, Record<string, string>> = { 'proposal.closed': { status: 'rejected' } };
const paramsFor = (kind: string) => PARAMS[kind] ?? {};

describe('templates', () => {
  it('only exist for kinds in the notice catalog, and none is marketing', () => {
    for (const kind of Object.keys(TEMPLATES)) {
      const def = getNoticeDefinition(kind);
      expect(def).toBeDefined();
      expect(def?.classification).not.toBe(NoticeClass.MARKETING);
    }
  });

  it.each(Object.keys(TEMPLATES).flatMap((k) => SUPPORTED_LOCALES.flatMap((l) => Object.values(NotificationChannel).map((c) => [k, l, c] as const))))(
    '%s renders in %s for %s with no leftover placeholders and no markup',
    (kind, locale, channel) => {
      const out = renderTemplate(kind, locale, paramsFor(kind), channel);
      expect(out.locale).toBe(locale);
      expect(out.title.length).toBeGreaterThan(0);
      expect(out.body.length).toBeGreaterThan(0);
      expect(out.title + out.body).not.toMatch(/\{\{|\}\}|<|>/);
    },
  );

  it('translates enumerated values per locale', () => {
    expect(renderTemplate('proposal.closed', 'en', { status: 'superseded' }, NotificationChannel.IN_APP).body).toContain('replaced by a newer proposal');
    expect(renderTemplate('proposal.closed', 'es', { status: 'rejected' }, NotificationChannel.IN_APP).body).toContain('rechazada');
    expect(renderTemplate('proposal.closed', 'fr', { status: 'expired' }, NotificationChannel.IN_APP).body).toContain('expirée');
  });

  it('falls back to English for an unknown or missing locale', () => {
    expect(renderTemplate('engagement.activated', 'de', {}, NotificationChannel.IN_APP).locale).toBe('en');
    expect(renderTemplate('engagement.activated', undefined, {}, NotificationChannel.IN_APP).locale).toBe('en');
    expect(renderTemplate('engagement.activated', '__proto__', {}, NotificationChannel.IN_APP).locale).toBe('en');
  });

  it('adds the right footer to email only: "required" for mandatory kinds, "choose" for optional ones', () => {
    const optionalEmail = renderTemplate('proposal.created', 'en', {}, NotificationChannel.EMAIL).body;
    const mandatoryEmail = renderTemplate('engagement.activated', 'en', {}, NotificationChannel.EMAIL).body;
    const inApp = renderTemplate('proposal.created', 'en', {}, NotificationChannel.IN_APP).body;
    expect(optionalEmail).toMatch(/choose which mentorship notifications/);
    expect(mandatoryEmail).toMatch(/required for your mentorship and cannot be turned off/);
    expect(inApp).not.toMatch(/notification settings|cannot be turned off/);
  });

  describe('safe data', () => {
    it.each([
      ['an injected value', 'proposal.closed', { status: '<script>alert(1)</script>' }],
      ['free text instead of a closed value', 'proposal.closed', { status: 'because I said so' }],
      ['a missing required param', 'proposal.closed', {}],
      ['a param the template does not declare', 'proposal.created', { name: 'Alice' }],
      ['a non-string value', 'proposal.closed', { status: 5 as unknown as string }],
      ['a prototype key', 'proposal.closed', { status: 'constructor' }],
    ])('rejects %s', (_n, kind, params) => {
      expect(() => validateParams(kind, params)).toThrow(TemplateError);
      expect(() => renderTemplate(kind, 'en', params, NotificationChannel.IN_APP)).toThrow(TemplateError);
    });

    it('rejects an unknown template', () => {
      expect(() => renderTemplate('nope', 'en', {}, NotificationChannel.IN_APP)).toThrow(expect.objectContaining({ code: 'UNKNOWN_TEMPLATE' }));
    });
  });

  it('every catalog kind that has a template is mandatory or optional transactional', () => {
    for (const d of NOTICE_CATALOG.filter((n) => TEMPLATES[n.kind])) {
      expect([NoticeClass.MANDATORY, NoticeClass.OPTIONAL]).toContain(d.classification);
    }
  });
});

describe('backoff and settings', () => {
  const s = { baseBackoffMs: 30_000, maxBackoffMs: 3_600_000 };
  it('grows exponentially within +/-20% jitter and is capped', () => {
    expect(backoffMs(1, s, () => 0.5)).toBe(30_000);
    expect(backoffMs(2, s, () => 0.5)).toBe(60_000);
    expect(backoffMs(3, s, () => 0.5)).toBe(120_000);
    expect(backoffMs(1, s, () => 0)).toBe(24_000);
    expect(backoffMs(1, s, () => 1)).toBe(36_000);
    expect(backoffMs(30, s, () => 0.5)).toBe(3_600_000);
    expect(backoffMs(0, s, () => 0.5)).toBe(30_000);
  });
  it('parses settings defensively', () => {
    const cfg = (env: Record<string, unknown>) => ({ get: (k: string) => env[k] }) as never;
    expect(loadOutboxSettings(cfg({}))).toMatchObject({ enqueueEnabled: true, dispatchEnabled: true, maxAttempts: 6 });
    expect(loadOutboxSettings(cfg({ MENTORSHIP_NOTIFICATIONS_DISPATCH_ENABLED: 'false' })).dispatchEnabled).toBe(false);
    expect(loadOutboxSettings(cfg({ MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS: '0' })).maxAttempts).toBe(6);
    expect(loadOutboxSettings(cfg({ MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS: 'x' })).maxAttempts).toBe(6);
    expect(loadOutboxSettings(cfg({ MENTORSHIP_NOTIFICATIONS_MAX_ATTEMPTS: '3' })).maxAttempts).toBe(3);
  });
});

describe('classifyEmailError', () => {
  it.each([
    [{ responseCode: 550 }, 'SMTP_REJECTED', 'permanent'],
    [{ responseCode: 451 }, 'SMTP_TEMPORARY', 'retryable'],
    [{ code: 'ECONNECTION' }, 'SMTP_UNREACHABLE', 'retryable'],
    [{ code: 'ENOTFOUND' }, 'SMTP_UNREACHABLE', 'retryable'],
    [{ code: 'ETIMEDOUT' }, 'SMTP_UNKNOWN_OUTCOME', 'unknown_outcome'],
    [{ code: 'ECONNRESET' }, 'SMTP_UNKNOWN_OUTCOME', 'unknown_outcome'],
    [new Error('whatever the provider said, with bob@example.com in it'), 'SMTP_UNKNOWN_OUTCOME', 'unknown_outcome'],
    [undefined, 'SMTP_UNKNOWN_OUTCOME', 'unknown_outcome'],
  ])('%p -> %s (%s) and never carries provider text', (err, code, kind) => {
    const e = classifyEmailError(err);
    expect([e.code, e.kind]).toEqual([code, kind]);
    expect(e.message).toBe(code);
  });
});
