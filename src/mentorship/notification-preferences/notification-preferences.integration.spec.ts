import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { MetricsService } from '../../metrics/metrics.service';
import { SessionService } from '../../session/session.service';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import { InMemoryModel } from '../testing/in-memory-model.testkit';
import { NotificationPreferencesController } from './notification-preferences.controller';
import { NotificationPreferencesService } from './notification-preferences.service';
import { NotificationPreference } from './schemas/notification-preference.schema';

const SECRET = 'prefs-secret';
const URL = '/mentorship/notification-preferences';

async function build() {
  const model = new InMemoryModel({ unique: [{ fields: ['userId'] }], defaults: () => ({ version: 0, history: [] }) });
  const metrics = { increment: jest.fn() };
  const moduleRef = await Test.createTestingModule({
    imports: [JwtModule.register({ secret: SECRET }), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100_000 }])],
    controllers: [NotificationPreferencesController],
    providers: [
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: ConfigService, useValue: { get: (k: string) => (k === 'jwtSecret' ? SECRET : undefined) } },
      { provide: SessionService, useValue: {} },
      { provide: MetricsService, useValue: metrics },
      MentorshipTelemetry,
      { provide: getModelToken(NotificationPreference.name), useValue: model },
      NotificationPreferencesService,
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true }, stopAtFirstError: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.init();
  await app.listen(0);
  const jwt = moduleRef.get(JwtService);
  return {
    app,
    model,
    metrics,
    service: moduleRef.get(NotificationPreferencesService),
    as: (sub: string, role = 'student') => ({ Authorization: `Bearer ${jwt.sign({ sub, email: `${sub}@t.test`, role })}` }),
  };
}
type H = Awaited<ReturnType<typeof build>>;

describe('MENTOR-102 notification preferences (HTTP integration)', () => {
  let h: H;
  const http = () => request(h.app.getHttpServer());
  beforeEach(async () => {
    h = await build();
  });
  afterEach(async () => {
    await h.app.close();
  });

  describe('authentication and catalog', () => {
    it('requires a token on every route', async () => {
      for (const path of ['/catalog', '', '/history']) await http().get(URL + path).expect(401);
      await http().patch(URL).send({}).expect(401);
    });

    it('serves a catalog that discloses mandatory notices and never marks marketing as mandatory', async () => {
      const res = await http().get(`${URL}/catalog`).set(h.as('u1')).expect(200);
      const cats = res.body.data.categories as Array<{ category: string; lockedChannels: string[]; mandatoryNotices: unknown[]; marketing: boolean; defaultEnabled: Record<string, boolean> }>;
      const payments = cats.find((c) => c.category === 'payments')!;
      expect(payments.lockedChannels).toEqual(['in_app', 'email']);
      expect(payments.mandatoryNotices.length).toBeGreaterThan(0);
      const marketing = cats.find((c) => c.category === 'marketing')!;
      expect(marketing).toMatchObject({ marketing: true, lockedChannels: [], mandatoryNotices: [] });
      expect(marketing.defaultEnabled).toEqual({ in_app: false, email: false, push: false });
      expect(res.body.data.disclosure).toMatch(/required/i);
    });
  });

  describe('reading', () => {
    it('returns defaults without creating a record', async () => {
      const res = await http().get(URL).set(h.as('u1')).expect(200);
      expect(res.body.data).toMatchObject({ version: 0, locale: 'en', timezone: 'UTC' });
      expect(res.body.data.categories.marketing).toEqual({ in_app: false, email: false, push: false });
      expect(res.body.data.effective.payments.email).toEqual({ enabled: true, locked: true });
      expect(res.body.data.effective.tasks.email).toEqual({ enabled: true, locked: false });
      expect(h.model.docs).toHaveLength(0);
    });

    it('cannot be pointed at another user: no id is accepted anywhere', async () => {
      await http().patch(URL).set(h.as('u1')).send({ categories: { tasks: { email: false } } }).expect(200);
      const other = await http().get(URL).set(h.as('u2')).expect(200);
      expect(other.body.data.categories.tasks.email).toBe(true);
      await http().patch(URL).set(h.as('u2')).send({ userId: 'u1', categories: { tasks: { email: true } } }).expect(400);
      await http().get(`${URL}?userId=u1`).set(h.as('u2')).expect(200); // ignored, still u2's own
      const stillMine = await http().get(`${URL}?userId=u1`).set(h.as('u2'));
      expect(stillMine.body.data.categories.tasks.email).toBe(true);
    });
  });

  describe('updating', () => {
    it('applies a partial change, bumps version, and records history', async () => {
      const res = await http().patch(URL).set(h.as('u1')).send({ categories: { tasks: { email: false }, marketing: { email: true } }, locale: 'fr' }).expect(200);
      expect(res.body.data.changed).toBe(true);
      expect(res.body.data.preferences).toMatchObject({ version: 1, locale: 'fr' });
      expect(res.body.data.preferences.categories.tasks).toEqual({ in_app: true, email: false, push: false });
      expect(res.body.data.preferences.categories.sessions.email).toBe(true); // untouched
      const hist = await http().get(`${URL}/history`).set(h.as('u1'));
      expect(hist.body.data.items).toHaveLength(1);
      expect(hist.body.data.items[0]).toMatchObject({ version: 1, actorId: 'u1' });
      expect(hist.body.data.items[0].changes.map((c: { path: string }) => c.path).sort()).toEqual(['categories.marketing.email', 'categories.tasks.email', 'locale']);
    });

    it('a retried identical request changes nothing and adds no history', async () => {
      const body = { categories: { tasks: { email: false } } };
      await http().patch(URL).set(h.as('u1')).send(body).expect(200);
      const retry = await http().patch(URL).set(h.as('u1')).send(body).expect(200);
      expect(retry.body.data.changed).toBe(false);
      expect(retry.body.data.preferences.version).toBe(1);
      expect(h.model.docs[0].history).toHaveLength(1);
    });

    it('an empty patch is a no-op and does not create a record', async () => {
      const res = await http().patch(URL).set(h.as('u1')).send({}).expect(200);
      expect(res.body.data.changed).toBe(false);
      expect(h.model.docs).toHaveLength(0);
    });

    it('simultaneous identical updates apply once', async () => {
      const rs = await Promise.all([1, 2, 3, 4, 5].map(() => http().patch(URL).set(h.as('u1')).send({ categories: { tasks: { push: true } } })));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect(rs.filter((r) => r.body.data.changed)).toHaveLength(1);
      expect(h.model.docs).toHaveLength(1);
      expect(h.model.docs[0]).toMatchObject({ version: 1 });
      expect(h.model.docs[0].history).toHaveLength(1);
    });

    it('simultaneous different updates all land, none lost', async () => {
      const rs = await Promise.all([
        http().patch(URL).set(h.as('u1')).send({ categories: { tasks: { email: false } } }),
        http().patch(URL).set(h.as('u1')).send({ categories: { proposals: { email: false } } }),
        http().patch(URL).set(h.as('u1')).send({ locale: 'es' }),
      ]);
      expect(rs.every((r) => r.status === 200)).toBe(true);
      const doc = h.model.docs[0];
      expect(doc.version).toBe(3);
      expect(doc.categories.tasks.email).toBe(false);
      expect(doc.categories.proposals.email).toBe(false);
      expect(doc.locale).toBe('es');
    });

    it('expectedVersion detects a concurrent edit with 409', async () => {
      await http().patch(URL).set(h.as('u1')).send({ locale: 'es' }).expect(200);
      const stale = await http().patch(URL).set(h.as('u1')).send({ expectedVersion: 0, locale: 'fr' });
      expect(stale.status).toBe(409);
      expect(stale.body.errorCode).toBe('MENTOR_PREF_VERSION_CONFLICT');
      expect(stale.body.details).toEqual({ currentVersion: 1 });
      await http().patch(URL).set(h.as('u1')).send({ expectedVersion: 1, locale: 'fr' }).expect(200);
    });

    it('keeps only the most recent 100 history entries', async () => {
      for (let i = 0; i < 105; i += 1) {
        await h.service.update('u1', { quietHours: { start: `${String(i % 2 ? 21 : 20).padStart(2, '0')}:00` } });
      }
      expect(h.model.docs[0].version).toBe(105);
      expect(h.model.docs[0].history).toHaveLength(100);
      const hist = await http().get(`${URL}/history?limit=3`).set(h.as('u1'));
      expect(hist.body.data.items.map((e: { version: number }) => e.version)).toEqual([105, 104, 103]);
    });
  });

  describe('lost updates and identity at the service boundary', () => {
    /** Makes the next read return a snapshot taken earlier, as if another request committed in between. */
    const staleReadOnce = (snapshot: unknown) => {
      const real = h.model.findOne.bind(h.model);
      let used = false;
      jest.spyOn(h.model, 'findOne').mockImplementation(((filter: object) => {
        if (!used) {
          used = true;
          return { lean: () => ({ exec: () => Promise.resolve(snapshot) }) };
        }
        return real(filter);
      }) as never);
    };

    it('a first-write that read a stale "no record" never overwrites a newer record', async () => {
      await h.service.update('u1', { locale: 'es' });
      staleReadOnce(null);
      const res = await h.service.update('u1', { categories: { tasks: { email: false } } });
      expect(res.changed).toBe(true);
      expect(h.model.docs[0]).toMatchObject({ version: 2, locale: 'es' });
      expect(h.model.docs[0].categories.tasks.email).toBe(false);
    });

    it('an update computed from an older version is retried on top of the latest, not applied over it', async () => {
      await h.service.update('u1', { locale: 'es' });
      const v1 = JSON.parse(JSON.stringify(h.model.docs[0])) as unknown;
      await h.service.update('u1', { timezone: 'Africa/Lagos' });
      staleReadOnce(v1);
      await h.service.update('u1', { categories: { tasks: { email: false } } });
      expect(h.model.docs[0]).toMatchObject({ version: 3, locale: 'es', timezone: 'Africa/Lagos' });
      expect(h.model.docs[0].history.map((e: { version: number }) => e.version)).toEqual([1, 2, 3]);
    });

    it('refuses an empty identity for every operation, independent of the HTTP guard', async () => {
      for (const bad of ['', undefined as unknown as string, 42 as unknown as string]) {
        await expect(h.service.get(bad)).rejects.toMatchObject({ status: 403 });
        await expect(h.service.update(bad, { locale: 'es' })).rejects.toMatchObject({ status: 403 });
        await expect(h.service.history(bad, {})).rejects.toMatchObject({ status: 403 });
      }
      expect(h.model.docs).toHaveLength(0);
    });
  });

  describe('mandatory notices cannot be switched off', () => {
    it.each([
      ['payments', 'email', ['payment.receipt', 'payment.refund', 'payment.failed']],
      ['payments', 'in_app', ['payment.receipt', 'payment.refund', 'payment.failed']],
      ['safety', 'email', ['safety.case_update', 'safety.alert']],
      ['sessions', 'in_app', ['session.cancelled']],
      ['applications', 'email', ['application.decision']],
    ])('422 turning off %s on %s, and nothing is saved', async (category, channel, notices) => {
      const res = await http().patch(URL).set(h.as('u1')).send({ categories: { [category]: { [channel]: false }, tasks: { email: false } } });
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('MENTOR_PREF_MANDATORY_LOCKED');
      expect(res.body.details.locked).toEqual([{ category, channel, notices }]);
      expect(h.model.docs).toHaveLength(0);
    });

    it('allows turning off the unlocked channels of the same category, and re-asserting locked ones', async () => {
      const res = await http().patch(URL).set(h.as('u1')).send({ categories: { payments: { push: true, email: true } } });
      expect(res.status).toBe(200);
      expect(res.body.data.preferences.effective.payments).toMatchObject({ push: { enabled: true, locked: false }, email: { enabled: true, locked: true } });
    });

    it('marketing has no locked channel: all of it can be turned off or on', async () => {
      await http().patch(URL).set(h.as('u1')).send({ categories: { marketing: { in_app: true, email: true, push: true } } }).expect(200);
      const off = await http().patch(URL).set(h.as('u1')).send({ categories: { marketing: { in_app: false, email: false, push: false } } });
      expect(off.status).toBe(200);
      expect(off.body.data.preferences.effective.marketing.email).toEqual({ enabled: false, locked: false });
    });
  });

  describe('validation', () => {
    it.each([
      ['unknown time zone', { timezone: 'Mars/Base' }],
      ['non-string time zone', { timezone: 5 }],
      ['unsupported locale', { locale: 'de' }],
      ['bad start time', { quietHours: { start: '25:00' } }],
      ['bad end time', { quietHours: { end: '7am' } }],
      ['non-boolean enabled', { quietHours: { enabled: 'yes' } }],
      ['non-boolean toggle', { categories: { tasks: { email: 'no' } } }],
      ['unknown category', { categories: { billing: { email: false } } }],
      ['unknown channel', { categories: { tasks: { sms: true } } }],
      ['unknown top-level field', { admin: true }],
      ['negative expectedVersion', { expectedVersion: -1 }],
      ['non-integer expectedVersion', { expectedVersion: 1.5 }],
    ])('400 for %s', async (_n, body) => {
      const res = await http().patch(URL).set(h.as('u1')).send(body);
      expect(res.status).toBe(400);
      expect(h.model.docs).toHaveLength(0);
    });

    it('400 when quiet hours would start and end at the same time', async () => {
      const res = await http().patch(URL).set(h.as('u1')).send({ quietHours: { enabled: true, start: '08:00', end: '08:00' } });
      expect(res.status).toBe(400);
      expect(h.model.docs).toHaveLength(0);
    });

    it('accepts quiet hours that wrap midnight with a zone', async () => {
      const res = await http().patch(URL).set(h.as('u1')).send({ timezone: 'Africa/Lagos', quietHours: { enabled: true, start: '22:00', end: '07:00' } });
      expect(res.status).toBe(200);
      expect(res.body.data.preferences).toMatchObject({ timezone: 'Africa/Lagos', quietHours: { enabled: true, start: '22:00', end: '07:00' } });
    });
  });

  describe('resolveDelivery (what the outbox asks before every send)', () => {
    const lagosNight = new Date('2026-12-19T21:30:00Z'); // 22:30 in Lagos
    const lagosDay = new Date('2026-12-19T11:00:00Z'); // 12:00 in Lagos

    it('uses defaults: optional notices go in-app and email, push is off', async () => {
      expect(await h.service.resolveDelivery('u1', 'task.assigned', lagosDay)).toMatchObject({
        channels: ['in_app', 'email'],
        deferred: null,
        suppressed: [{ channel: 'push', reason: 'user_opt_out' }],
        locale: 'en',
      });
    });

    it('honors an opt-out for optional notices, and applies it to the very next call', async () => {
      expect((await h.service.resolveDelivery('u1', 'task.assigned', lagosDay)).channels).toContain('email');
      await h.service.update('u1', { categories: { tasks: { email: false } } });
      expect((await h.service.resolveDelivery('u1', 'task.assigned', lagosDay)).channels).toEqual(['in_app']);
      await h.service.update('u1', { categories: { tasks: { email: true } } });
      expect((await h.service.resolveDelivery('u1', 'task.assigned', lagosDay)).channels).toContain('email');
    });

    it('mandatory notices are delivered on their required channels even if a stored record says otherwise', async () => {
      h.model.seed({ userId: 'legacy', version: 1, categories: { payments: { in_app: false, email: false, push: false } } });
      const d = await h.service.resolveDelivery('legacy', 'payment.receipt', lagosDay);
      expect(d.channels).toEqual(['in_app', 'email']);
      expect(d.suppressed).toEqual([{ channel: 'push', reason: 'user_opt_out' }]);
    });

    it('marketing is never sent by default, only after explicit opt-in, and only on the chosen channels', async () => {
      expect((await h.service.resolveDelivery('u1', 'marketing.digest', lagosDay)).channels).toEqual([]);
      await h.service.update('u1', { categories: { marketing: { email: true } } });
      expect((await h.service.resolveDelivery('u1', 'marketing.digest', lagosDay)).channels).toEqual(['email']);
      expect((await h.service.resolveDelivery('u1', 'application.update', lagosDay)).channels).not.toContain('push');
    });

    it('quiet hours hold email and push in the user time zone, but not in-app', async () => {
      await h.service.update('u1', { timezone: 'Africa/Lagos', quietHours: { enabled: true, start: '22:00', end: '07:00' }, categories: { tasks: { push: true } } });
      const d = await h.service.resolveDelivery('u1', 'task.assigned', lagosNight);
      expect(d.channels).toEqual(['in_app']);
      expect(d.deferred).toEqual({ channels: ['email', 'push'], until: new Date('2026-12-20T06:00:00.000Z') });
      const day = await h.service.resolveDelivery('u1', 'task.assigned', lagosDay);
      expect(day.deferred).toBeNull();
      expect(day.channels).toEqual(['in_app', 'email', 'push']);
    });

    it('urgent safety and failed-payment notices ignore quiet hours; other mandatory notices are held, not dropped', async () => {
      await h.service.update('u1', { timezone: 'Africa/Lagos', quietHours: { enabled: true, start: '22:00', end: '07:00' } });
      expect((await h.service.resolveDelivery('u1', 'safety.alert', lagosNight)).channels).toEqual(['in_app', 'email']);
      expect((await h.service.resolveDelivery('u1', 'payment.failed', lagosNight)).deferred).toBeNull();
      const cancelled = await h.service.resolveDelivery('u1', 'session.cancelled', lagosNight);
      expect(cancelled.channels).toEqual(['in_app']);
      expect(cancelled.deferred?.channels).toEqual(['email']);
    });

    it('marketing is held during quiet hours like any other non-urgent notice', async () => {
      await h.service.update('u1', { timezone: 'Africa/Lagos', quietHours: { enabled: true, start: '22:00', end: '07:00' }, categories: { marketing: { email: true } } });
      const d = await h.service.resolveDelivery('u1', 'marketing.promotion', lagosNight);
      expect(d.channels).toEqual([]);
      expect(d.deferred?.channels).toEqual(['email']);
    });

    it('disabled quiet hours never defer', async () => {
      await h.service.update('u1', { timezone: 'Africa/Lagos', quietHours: { enabled: false, start: '22:00', end: '07:00' } });
      expect((await h.service.resolveDelivery('u1', 'task.assigned', lagosNight)).deferred).toBeNull();
    });

    it('returns the saved locale and refuses unknown notice kinds loudly', async () => {
      await h.service.update('u1', { locale: 'es' });
      expect((await h.service.resolveDelivery('u1', 'task.assigned', lagosDay)).locale).toBe('es');
      await expect(h.service.resolveDelivery('u1', 'nope.nope', lagosDay)).rejects.toThrow(/Unknown notice kind/);
    });
  });
});
