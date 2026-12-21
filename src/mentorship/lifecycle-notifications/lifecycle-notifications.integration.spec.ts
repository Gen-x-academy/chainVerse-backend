import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { DomainEvents } from '../../events/event-names';
import { MetricsService } from '../../metrics/metrics.service';
import { Notification } from '../../notification/schemas/notification.schema';
import { SessionService } from '../../session/session.service';
import { captureLogs } from '../messaging/messaging.harness.testkit';
import { NotificationPreferencesService } from '../notification-preferences/notification-preferences.service';
import { NotificationPreference } from '../notification-preferences/schemas/notification-preference.schema';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import { InMemoryModel } from '../testing/in-memory-model.testkit';
import {
  CHANNEL_ADAPTERS,
  ChannelAdapter,
  DeliveryError,
  InAppChannelAdapter,
  OutboundMessage,
  RecipientDirectory,
} from './channel-adapters';
import { LifecycleNotificationsController } from './lifecycle-notifications.controller';
import { LifecycleNotificationsListener } from './lifecycle-notifications.listener';
import { LifecycleNotificationsService } from './lifecycle-notifications.service';
import { NotificationOutbox } from './schemas/notification-outbox.schema';
import { NotificationChannel } from '../notification-preferences/notice-catalog';

const SECRET = 'outbox-secret';
const T0 = new Date('2026-12-19T12:00:00Z'); // 13:00 in Lagos
const MIN = 60_000;
const ADDRESS = 'alice@secret.test';
/** Requeue over HTTP stamps the real clock, so dispatch just after it. */
const afterNow = () => new Date(Date.now() + MIN);

const proposalPayload = (o: Record<string, unknown> = {}) => ({
  proposalId: 'p1', mentorId: 'mentor-1', menteeId: 'mentee-1', programId: 'g1',
  termsVersion: 1, initiatorKind: 'mentor', coordinatorId: null, occurredAt: new Date(), ...o,
});

async function build(env: Record<string, string> = {}) {
  const outbox = new InMemoryModel({ unique: [{ fields: ['dedupeKey'] }] });
  const notifications = new InMemoryModel();
  const prefsModel = new InMemoryModel({ unique: [{ fields: ['userId'] }], defaults: () => ({ version: 0, history: [] }) });
  const metrics = { increment: jest.fn() };

  const email = {
    available: true,
    send: jest.fn(async (_m: OutboundMessage): Promise<void> => undefined),
  };
  const emailAdapter: ChannelAdapter = {
    channel: NotificationChannel.EMAIL,
    needsAddress: true,
    isAvailable: () => email.available,
    send: (m) => email.send(m),
  };
  const users = new Map<string, { email: string; emailVerified: boolean }>();
  for (const id of ['mentor-1', 'mentee-1', 'mentee-2']) users.set(id, { email: ADDRESS, emailVerified: true });
  const directory: RecipientDirectory = { find: jest.fn((id: string) => Promise.resolve(users.get(id) ?? null)) };

  const moduleRef = await Test.createTestingModule({
    imports: [
      EventEmitterModule.forRoot(),
      JwtModule.register({ secret: SECRET }),
      ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100_000 }]),
    ],
    controllers: [LifecycleNotificationsController],
    providers: [
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: ConfigService, useValue: { get: (k: string) => (k === 'jwtSecret' ? SECRET : env[k]) } },
      { provide: SessionService, useValue: {} },
      { provide: MetricsService, useValue: metrics },
      MentorshipTelemetry,
      { provide: getModelToken(NotificationOutbox.name), useValue: outbox },
      { provide: getModelToken(Notification.name), useValue: notifications },
      { provide: getModelToken(NotificationPreference.name), useValue: prefsModel },
      NotificationPreferencesService,
      InAppChannelAdapter,
      {
        provide: CHANNEL_ADAPTERS,
        useFactory: (inApp: InAppChannelAdapter) => [inApp, emailAdapter],
        inject: [InAppChannelAdapter],
      },
      { provide: RecipientDirectory, useValue: directory },
      LifecycleNotificationsService,
      LifecycleNotificationsListener,
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true }, stopAtFirstError: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.init();
  await app.listen(0);
  const jwt = moduleRef.get(JwtService);

  const make = () =>
    new LifecycleNotificationsService(
      outbox as never, moduleRef.get(NotificationPreferencesService), directory,
      moduleRef.get(MentorshipTelemetry), moduleRef.get(ConfigService),
      [moduleRef.get(InAppChannelAdapter), emailAdapter],
    );

  return {
    app, outbox, notifications, prefsModel, metrics, email, users, directory, make,
    service: moduleRef.get(LifecycleNotificationsService),
    prefs: moduleRef.get(NotificationPreferencesService),
    inApp: moduleRef.get(InAppChannelAdapter),
    emitter: moduleRef.get(EventEmitter2),
    /**
     * Emits, then waits for the async listener. Listeners are scheduled with
     * setImmediate, so emitAsync resolves first; two macrotask ticks let the
     * handler and its promise chain finish. No sleeps.
     */
    emit: async (event: string, payload: unknown) => {
      const emitter = moduleRef.get(EventEmitter2);
      await emitter.emitAsync(event, payload);
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    },
    as: (sub: string, role = 'admin') => ({ Authorization: `Bearer ${jwt.sign({ sub, email: `${sub}@t.test`, role })}` }),
    rowsFor: (channel?: string) => outbox.docs.filter((d) => !channel || d.channel === channel),
  };
}
type H = Awaited<ReturnType<typeof build>>;

const intent = (o: Record<string, unknown> = {}) => ({
  kind: 'proposal.created', eventKey: 'proposal.created:p1:v1', recipients: ['mentee-1'],
  params: {}, refs: { proposalId: 'p1' }, ...o,
});

describe('MENTOR-103 lifecycle notifications', () => {
  let h: H;
  beforeEach(async () => { h = await build(); });
  afterEach(async () => { await h.app.close(); jest.restoreAllMocks(); });

  describe('domain events become outbox rows (and nothing else)', () => {
    it('proposal created by the mentor notifies only the mentee, on in-app and email', async () => {
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, proposalPayload());
      expect(h.outbox.docs.map((d) => [d.recipientId, d.channel, d.kind, d.status]).sort()).toEqual([
        ['mentee-1', 'email', 'proposal.created', 'pending'],
        ['mentee-1', 'in_app', 'proposal.created', 'pending'],
      ]);
      expect(h.email.send).not.toHaveBeenCalled();
    });

    it.each([
      ['mentee', ['mentor-1']],
      ['coordinator', ['mentor-1', 'mentee-1']],
      ['system', ['mentor-1', 'mentee-1']],
    ])('proposal created by a %s notifies %j', async (initiatorKind, who) => {
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, proposalPayload({ initiatorKind }));
      expect([...new Set(h.outbox.docs.map((d) => d.recipientId))].sort()).toEqual([...who].sort());
    });

    it('adjusted notifies both; engagement activated notifies both', async () => {
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_ADJUSTED, proposalPayload({ termsVersion: 2 }));
      await h.emit(DomainEvents.MENTORSHIP_ENGAGEMENT_ACTIVATED, { engagementId: 'e1', proposalId: 'p1', mentorId: 'mentor-1', menteeId: 'mentee-1', programId: 'g1', termsHash: 'x', coordinatorAssisted: false, occurredAt: new Date() });
      expect(h.outbox.docs.filter((d) => d.kind === 'proposal.adjusted')).toHaveLength(4);
      expect(h.outbox.docs.filter((d) => d.kind === 'engagement.activated')).toHaveLength(4);
    });

    it('closed excludes whoever closed it, and carries only the closed-set status', async () => {
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CLOSED, proposalPayload({ status: 'withdrawn', closedBy: 'mentee-1' }));
      expect(h.outbox.docs.map((d) => d.recipientId)).toEqual(['mentor-1', 'mentor-1']);
      expect(h.outbox.docs[0].params).toEqual({ status: 'withdrawn' });
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CLOSED, proposalPayload({ proposalId: 'p2', status: 'expired', closedBy: 'system' }));
      expect(h.outbox.docs.filter((d) => d.refs.proposalId === 'p2')).toHaveLength(4);
    });

    it('the same event delivered twice creates no second row', async () => {
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, proposalPayload());
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, proposalPayload());
      expect(h.outbox.docs).toHaveLength(2);
      const again = await h.service.enqueue(intent());
      expect(again).toEqual({ created: 0, duplicates: 2 });
    });

    it('concurrent identical enqueues create each row once', async () => {
      const rs = await Promise.all([1, 2, 3, 4].map(() => h.service.enqueue(intent())));
      expect(rs.reduce((n, r) => n + r.created, 0)).toBe(2);
      expect(h.outbox.docs).toHaveLength(2);
    });

    it('a new terms version is a new event; the same version is not', async () => {
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_ADJUSTED, proposalPayload({ termsVersion: 2 }));
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_ADJUSTED, proposalPayload({ termsVersion: 3 }));
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_ADJUSTED, proposalPayload({ termsVersion: 3 }));
      expect(h.outbox.docs).toHaveLength(8);
    });

    it('never handles application decisions (the existing dispatcher owns those)', async () => {
      await h.emit(DomainEvents.MENTORSHIP_APPLICATION_DECIDED, { applicantId: 'mentee-1', applicationId: 'a1', programId: 'g1', decisionId: 'd1', decisionType: 'accept' });
      expect(h.outbox.docs).toHaveLength(0);
    });

    it('a failing listener never breaks the emitter: the error is contained and counted', async () => {
      await expect(h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CLOSED, proposalPayload({ status: 'not-a-status', closedBy: 'x' }))).resolves.toBeUndefined();
      expect(h.outbox.docs).toHaveLength(0);
      expect(h.metrics.increment).toHaveBeenCalledWith('mentorship_notification_enqueue_errors_total', { kind: 'proposal.closed' }, 1);
    });

    it('enqueueing never calls a provider, so an outage cannot affect the domain operation', async () => {
      h.email.send.mockRejectedValue(new Error('provider down'));
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, proposalPayload());
      expect(h.email.send).not.toHaveBeenCalled();
      expect(h.outbox.docs).toHaveLength(2);
    });

    it('the enqueue kill switch stops new rows', async () => {
      await h.app.close();
      h = await build({ MENTORSHIP_NOTIFICATIONS_ENQUEUE_ENABLED: 'false' });
      await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CREATED, proposalPayload());
      expect(h.outbox.docs).toHaveLength(0);
    });

    it('rejects a programming error loudly: unknown kind or off-list params', async () => {
      await expect(h.service.enqueue(intent({ kind: 'nope.nope' }))).rejects.toThrow();
      await expect(h.service.enqueue(intent({ params: { name: 'Alice' } }))).rejects.toThrow();
    });
  });

  describe('delivery', () => {
    it('sends in-app and email, templated and localized, with safe content only', async () => {
      await h.prefs.update('mentee-1', { locale: 'es' });
      await h.service.enqueue(intent(), T0);
      const s = await h.service.dispatchDue(T0);
      expect(s).toMatchObject({ claimed: 2, sent: 2, dead: 0 });
      expect(h.notifications.docs).toHaveLength(1);
      expect(h.notifications.docs[0]).toMatchObject({ userId: 'mentee-1', title: 'Nueva propuesta de mentoría', type: 'mentorship', isRead: false });
      expect(h.notifications.docs[0].metadata).toMatchObject({ kind: 'proposal.created', proposalId: 'p1', dedupeKey: 'proposal.created:p1:v1:mentee-1:in_app' });
      const sent = h.email.send.mock.calls[0][0];
      expect(sent.to).toBe(ADDRESS);
      expect(sent.title).toBe('Nueva propuesta de mentoría');
      expect(sent.body).toMatch(/Puedes elegir qué notificaciones/);
      expect(h.rowsFor().every((r) => r.status === 'sent' && r.sentAt instanceof Date)).toBe(true);
    });

    it('renders the closed-set status in the recipient locale', async () => {
      await h.prefs.update('mentor-1', { locale: 'fr' });
      await h.service.enqueue(intent({ kind: 'proposal.closed', eventKey: 'proposal.closed:p1:rejected', recipients: ['mentor-1'], params: { status: 'rejected' } }), T0);
      await h.service.dispatchDue(T0);
      expect(h.notifications.docs[0].message).toContain('refusée');
    });

    it('in-app is exactly-once even if a row is sent twice', async () => {
      await h.service.enqueue(intent(), T0);
      await h.service.dispatchDue(T0);
      const row = h.rowsFor('in_app')[0];
      Object.assign(row, { status: 'pending', nextAttemptAt: T0 });
      await h.service.dispatchDue(T0);
      expect(h.notifications.docs).toHaveLength(1);
    });

    it('does nothing when there is nothing due, and respects the dispatch kill switch', async () => {
      expect((await h.service.dispatchDue(T0)).claimed).toBe(0);
      await h.service.enqueue(intent(), T0);
      await h.app.close();
      h = await build({ MENTORSHIP_NOTIFICATIONS_DISPATCH_ENABLED: 'false' });
      await h.service.enqueue(intent(), T0);
      expect((await h.service.dispatchDue(T0)).claimed).toBe(0);
      expect(h.rowsFor().every((r) => r.status === 'pending')).toBe(true);
    });

    it('does not claim rows that are not yet due, and works through the batch limit', async () => {
      await h.service.enqueue(intent(), new Date(T0.getTime() + 10 * MIN));
      expect((await h.service.dispatchDue(T0)).claimed).toBe(0);
      for (let i = 0; i < 40; i += 1) await h.service.enqueue(intent({ eventKey: `e${i}`, recipients: ['mentee-2'] }), T0);
      expect((await h.service.dispatchDue(T0)).claimed).toBe(25);
      expect((await h.service.dispatchDue(T0)).claimed).toBe(25);
    });

    it('claims the longest-waiting rows first, regardless of insertion order', async () => {
      // i=0 is the newest and is inserted first, so insertion order is the opposite of due order.
      for (let i = 0; i < 40; i += 1) {
        await h.service.enqueue(intent({ eventKey: `ord${i}`, recipients: ['mentee-2'] }), new Date(T0.getTime() - i * MIN));
      }
      await h.service.dispatchDue(T0);
      expect(h.rowsFor().filter((r) => r.status === 'sent')).toHaveLength(25);
      const oldestFirst = Array.from({ length: 40 }, (_v, i) => `ord${39 - i}`);
      const sentKeys = new Set(h.rowsFor().filter((r) => r.status === 'sent').map((r) => /ord\d+/.exec(r.dedupeKey)![0]));
      // 25 claims across two channels per event cover the 13 oldest events (the 13th partially).
      for (const key of oldestFirst.slice(0, 12)) expect(sentKeys.has(key)).toBe(true);
      for (const key of oldestFirst.slice(14)) expect(sentKeys.has(key)).toBe(false);
    });

    it('two dispatchers running at once send every row exactly once', async () => {
      const other = h.make();
      for (let i = 0; i < 12; i += 1) await h.service.enqueue(intent({ eventKey: `e${i}`, recipients: ['mentee-2'] }), T0);
      await Promise.all([h.service.dispatchDue(T0), other.dispatchDue(T0)]);
      expect(h.rowsFor().filter((r) => r.status === 'sent')).toHaveLength(24);
      expect(h.email.send).toHaveBeenCalledTimes(12);
      expect(h.notifications.docs).toHaveLength(12);
      expect(new Set(h.email.send.mock.calls.map((c) => c[0].dedupeKey)).size).toBe(12);
    });
  });

  describe('preferences are applied at send time', () => {
    it('an opt-out made after enqueue is honoured; the other channel still goes out', async () => {
      await h.service.enqueue(intent(), T0);
      await h.prefs.update('mentee-1', { categories: { proposals: { email: false } } });
      await h.service.dispatchDue(T0);
      expect(h.rowsFor('email')[0]).toMatchObject({ status: 'suppressed', lastCode: 'user_opt_out' });
      expect(h.rowsFor('in_app')[0].status).toBe('sent');
      expect(h.email.send).not.toHaveBeenCalled();
    });

    it('mandatory in-app cannot be opted out of', async () => {
      await h.service.enqueue(intent({ kind: 'engagement.activated', eventKey: 'engagement.activated:e1', params: {} }), T0);
      await h.service.dispatchDue(T0);
      expect(h.rowsFor('in_app')[0].status).toBe('sent');
    });

    it('quiet hours hold email until they end, give the attempt back, and send then', async () => {
      await h.prefs.update('mentee-1', { timezone: 'Africa/Lagos', quietHours: { enabled: true, start: '22:00', end: '07:00' } });
      const night = new Date('2026-12-19T21:30:00Z'); // 22:30 Lagos
      await h.service.enqueue(intent(), night);
      const s = await h.service.dispatchDue(night);
      expect(s).toMatchObject({ sent: 1, deferred: 1 });
      const email = h.rowsFor('email')[0];
      expect(email).toMatchObject({ status: 'pending', attempts: 0, lastCode: 'DEFERRED_QUIET_HOURS' });
      expect(email.nextAttemptAt).toEqual(new Date('2026-12-20T06:00:00.000Z'));
      expect((await h.service.dispatchDue(new Date('2026-12-20T05:59:00Z'))).claimed).toBe(0);
      expect((await h.service.dispatchDue(new Date('2026-12-20T06:00:00Z'))).sent).toBe(1);
      expect(h.email.send).toHaveBeenCalledTimes(1);
    });

    it('uses the locale saved at send time', async () => {
      await h.service.enqueue(intent(), T0);
      await h.prefs.update('mentee-1', { locale: 'fr' });
      await h.service.dispatchDue(T0);
      expect(h.notifications.docs[0].title).toBe('Nouvelle proposition de mentorat');
    });
  });

  describe('retries and dead-letter handling', () => {
    beforeEach(async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('in_app')[0], { status: 'sent' });
    });
    const email = () => h.rowsFor('email')[0];

    it('a retryable failure backs off, is not retried early, and succeeds later', async () => {
      h.email.send.mockRejectedValueOnce(new DeliveryError('SMTP_UNREACHABLE', 'retryable'));
      const s = await h.service.dispatchDue(T0);
      expect(s.retried).toBe(1);
      expect(email()).toMatchObject({ status: 'pending', attempts: 1, lastCode: 'SMTP_UNREACHABLE', lockedUntil: null });
      const wait = email().nextAttemptAt.getTime() - T0.getTime();
      expect(wait).toBeGreaterThanOrEqual(24_000);
      expect(wait).toBeLessThanOrEqual(36_000);
      expect((await h.service.dispatchDue(new Date(T0.getTime() + 20_000))).claimed).toBe(0);
      expect((await h.service.dispatchDue(new Date(T0.getTime() + 40_000))).sent).toBe(1);
      expect(email()).toMatchObject({ status: 'sent', attempts: 2, lastCode: null });
    });

    it('dead-letters after the attempt budget and says why', async () => {
      h.email.send.mockRejectedValue(new DeliveryError('SMTP_UNREACHABLE', 'retryable'));
      let now = T0;
      for (let i = 0; i < 8; i += 1) {
        await h.service.dispatchDue(now);
        now = new Date(now.getTime() + 2 * 3600_000);
      }
      expect(email()).toMatchObject({ status: 'dead', attempts: 6, lastCode: 'SMTP_UNREACHABLE' });
      expect(h.email.send).toHaveBeenCalledTimes(6);
      expect(h.metrics.increment).toHaveBeenCalledWith('mentorship_notification_outbox_total', expect.objectContaining({ event: 'dead', channel: 'email', reason: 'SMTP_UNREACHABLE' }), 1);
    });

    it('a permanent failure dead-letters immediately', async () => {
      h.email.send.mockRejectedValue(new DeliveryError('SMTP_REJECTED', 'permanent'));
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'dead', attempts: 1, lastCode: 'SMTP_REJECTED' });
    });

    it('an unknown email outcome is dead-lettered, never retried (no duplicate emails)', async () => {
      h.email.send.mockRejectedValue(new DeliveryError('SMTP_UNKNOWN_OUTCOME', 'unknown_outcome'));
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'dead', lastCode: 'UNKNOWN_OUTCOME' });
      await h.service.dispatchDue(new Date(T0.getTime() + 3600_000));
      expect(h.email.send).toHaveBeenCalledTimes(1);
    });

    it('an unexpected error is treated as an unknown outcome and its text is discarded', async () => {
      h.email.send.mockRejectedValue(new Error(`550 ${ADDRESS} mailbox full`));
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'dead', lastCode: 'UNKNOWN_OUTCOME' });
      expect(JSON.stringify(h.outbox.docs)).not.toContain('secret.test');
    });

    it('an unknown in-app outcome is retried, because in-app de-duplicates', async () => {
      Object.assign(h.rowsFor('in_app')[0], { status: 'pending', nextAttemptAt: T0, attempts: 0 });
      jest.spyOn(h.inApp, 'send').mockRejectedValueOnce(new DeliveryError('X', 'unknown_outcome'));
      await h.service.dispatchDue(T0);
      expect(h.rowsFor('in_app')[0]).toMatchObject({ status: 'pending', lastCode: 'X' });
    });

    it('unavailable provider: suppressed, not "sent"; requeue after fixing sends it', async () => {
      h.email.available = false;
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'suppressed', lastCode: 'channel_unavailable' });
      expect(h.email.send).not.toHaveBeenCalled();
      h.email.available = true;
      await request(h.app.getHttpServer()).post(`/mentorship/notifications/outbox/${String(email()._id)}/requeue`).set(h.as('admin-1')).expect(200);
      expect((await h.service.dispatchDue(afterNow())).sent).toBe(1);
    });

    it('unverified address: suppressed; missing recipient: dead; neither calls the provider', async () => {
      h.users.set('mentee-1', { email: ADDRESS, emailVerified: false });
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'suppressed', lastCode: 'email_unverified' });
      h.users.delete('mentee-1');
      Object.assign(email(), { status: 'pending', nextAttemptAt: T0, attempts: 0 });
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'dead', lastCode: 'RECIPIENT_NOT_FOUND' });
      expect(h.email.send).not.toHaveBeenCalled();
    });

    it('a corrupted row (params outside the closed set) is dead-lettered, not sent', async () => {
      Object.assign(email(), { kind: 'proposal.closed', params: { status: '<script>' } });
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'dead', lastCode: 'TEMPLATE_BAD_PARAM' });
      expect(h.email.send).not.toHaveBeenCalled();
    });

    it('a preferences outage is retried, not lost', async () => {
      jest.spyOn(h.prefs, 'resolveDelivery').mockRejectedValueOnce(new Error('db down'));
      await h.service.dispatchDue(T0);
      expect(email()).toMatchObject({ status: 'pending', lastCode: 'PREFERENCES_UNAVAILABLE', attempts: 1 });
    });
  });

  describe('crashed and stale workers', () => {
    const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };

    it('a lease that expired before any provider call is simply retried', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('in_app')[0], { status: 'sent' });
      Object.assign(h.rowsFor('email')[0], { status: 'dispatching', lockedUntil: new Date(T0.getTime() - MIN), lockOwner: 'dead-worker', sendStartedAt: null });
      const s = await h.service.dispatchDue(T0);
      expect(s.recovered).toBe(1);
      expect(s.sent).toBe(1);
      expect(h.email.send).toHaveBeenCalledTimes(1);
    });

    it('an expired lease with an email send in flight is dead-lettered as unknown, never re-sent', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('in_app')[0], { status: 'sent' });
      Object.assign(h.rowsFor('email')[0], { status: 'dispatching', lockedUntil: new Date(T0.getTime() - MIN), lockOwner: 'dead-worker', sendStartedAt: new Date(T0.getTime() - 2 * MIN) });
      await h.service.dispatchDue(T0);
      expect(h.rowsFor('email')[0]).toMatchObject({ status: 'dead', lastCode: 'UNKNOWN_OUTCOME' });
      expect(h.email.send).not.toHaveBeenCalled();
    });

    it('an expired in-app send is retried safely (the upsert de-duplicates)', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('email')[0], { status: 'sent' });
      Object.assign(h.rowsFor('in_app')[0], { status: 'dispatching', lockedUntil: new Date(T0.getTime() - MIN), lockOwner: 'dead-worker', sendStartedAt: new Date(T0.getTime() - 2 * MIN) });
      await h.service.dispatchDue(T0);
      expect(h.rowsFor('in_app')[0].status).toBe('sent');
      expect(h.notifications.docs).toHaveLength(1);
    });

    it('a slow email worker whose lease was recovered cannot overwrite the newer state', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('in_app')[0], { status: 'sent' });
      const g = gate();
      h.email.send.mockImplementationOnce(async () => { await g.p; });
      const slow = h.service.dispatchDue(T0);
      await new Promise((r) => setImmediate(r));
      expect(h.rowsFor('email')[0].status).toBe('dispatching');

      const other = h.make();
      await other.dispatchDue(new Date(T0.getTime() + 3 * MIN)); // lease (2 min) has expired
      expect(h.rowsFor('email')[0]).toMatchObject({ status: 'dead', lastCode: 'UNKNOWN_OUTCOME' });

      g.open();
      await slow;
      expect(h.rowsFor('email')[0]).toMatchObject({ status: 'dead', lastCode: 'UNKNOWN_OUTCOME', sentAt: null });
      expect(h.email.send).toHaveBeenCalledTimes(1);
    });

    it('a slow in-app worker and its replacement still produce one notification and one final state', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('email')[0], { status: 'sent' });
      const g = gate();
      const real = h.inApp.send.bind(h.inApp);
      jest.spyOn(h.inApp, 'send').mockImplementationOnce(async (m) => { await g.p; await real(m); });
      const slow = h.service.dispatchDue(T0);
      await new Promise((r) => setImmediate(r));
      await h.make().dispatchDue(new Date(T0.getTime() + 3 * MIN));
      expect(h.rowsFor('in_app')[0].status).toBe('sent');
      g.open();
      await slow;
      expect(h.rowsFor('in_app')[0].status).toBe('sent');
      expect(h.notifications.docs).toHaveLength(1);
    });
  });

  describe('operations API (administrators only)', () => {
    const http = () => request(h.app.getHttpServer());
    const base = '/mentorship/notifications/outbox';

    it('requires authentication and the admin role on every route', async () => {
      await http().get(`${base}/stats`).expect(401);
      await http().get(`${base}/dead`).expect(401);
      await http().post(`${base}/abc/requeue`).expect(401);
      for (const role of ['student', 'tutor', 'moderator', 'librarian']) {
        await http().get(`${base}/stats`).set(h.as('u1', role)).expect(403);
        await http().get(`${base}/dead`).set(h.as('u1', role)).expect(403);
        await http().post(`${base}/${'a'.repeat(24)}/requeue`).set(h.as('u1', role)).expect(403);
      }
    });

    it('reports the backlog by status and how long the oldest row has waited', async () => {
      await h.service.enqueue(intent(), new Date(Date.now() - 90_000));
      const res = await http().get(`${base}/stats`).set(h.as('admin-1')).expect(200);
      expect(res.body.data.byStatus).toMatchObject({ pending: 2, sent: 0, dead: 0 });
      expect(res.body.data.oldestPendingLagSeconds).toBeGreaterThanOrEqual(89);
      expect(res.body.data).toMatchObject({ dispatchEnabled: true, enqueueEnabled: true });
    });

    it('lists dead letters with a machine code and no content, validates limit', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('in_app')[0], { status: 'sent' });
      h.email.send.mockRejectedValue(new DeliveryError('SMTP_REJECTED', 'permanent'));
      await h.service.dispatchDue(T0);
      const res = await http().get(`${base}/dead?limit=10`).set(h.as('admin-1')).expect(200);
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.data.items[0]).toMatchObject({ kind: 'proposal.created', channel: 'email', code: 'SMTP_REJECTED', attempts: 1 });
      expect(JSON.stringify(res.body)).not.toContain('secret.test');
      await http().get(`${base}/dead?limit=0`).set(h.as('admin-1')).expect(400);
      await http().get(`${base}/dead?limit=500`).set(h.as('admin-1')).expect(400);
    });

    it('requeue is idempotent, resets the budget, and the notification then sends', async () => {
      await h.service.enqueue(intent(), T0);
      Object.assign(h.rowsFor('in_app')[0], { status: 'sent' });
      h.email.send.mockRejectedValueOnce(new DeliveryError('SMTP_REJECTED', 'permanent'));
      await h.service.dispatchDue(T0);
      const id = String(h.rowsFor('email')[0]._id);
      const first = await http().post(`${base}/${id}/requeue`).set(h.as('admin-1')).expect(200);
      const second = await http().post(`${base}/${id}/requeue`).set(h.as('admin-1')).expect(200);
      expect(first.body.data).toMatchObject({ requeued: true, status: 'pending' });
      expect(second.body.data).toMatchObject({ requeued: false, status: 'pending' });
      expect(h.rowsFor('email')[0]).toMatchObject({ attempts: 0, requeueCount: 1, lastCode: null });
      expect((await h.service.dispatchDue(afterNow())).sent).toBe(1);
    });

    it('never overrides a user opt-out, a sent row, or a missing / malformed id', async () => {
      await h.service.enqueue(intent(), T0);
      await h.prefs.update('mentee-1', { categories: { proposals: { email: false } } });
      await h.service.dispatchDue(T0);
      const optOut = String(h.rowsFor('email')[0]._id);
      const sent = String(h.rowsFor('in_app')[0]._id);
      const r1 = await http().post(`${base}/${optOut}/requeue`).set(h.as('admin-1')).expect(409);
      expect(r1.body.errorCode).toBe('MENTOR_NOTIF_NOT_REQUEUEABLE');
      await http().post(`${base}/${sent}/requeue`).set(h.as('admin-1')).expect(409);
      const missing = await http().post(`${base}/${'f'.repeat(24)}/requeue`).set(h.as('admin-1')).expect(404);
      expect(missing.body.errorCode).toBe('MENTOR_NOTIF_NOT_FOUND');
      await http().post(`${base}/not-an-id/requeue`).set(h.as('admin-1')).expect(404);
      expect(h.rowsFor('email')[0].status).toBe('suppressed');
    });

    it('exposes no way to create or send a notification', async () => {
      await http().post(base).set(h.as('admin-1')).send({ kind: 'proposal.created' }).expect(404);
      await http().post(`${base}/send`).set(h.as('admin-1')).send({}).expect(404);
    });
  });

  describe('content never enters logs or telemetry', () => {
    it('no address, title or body is logged or used as a metric label, even on failures', async () => {
      const logs = captureLogs();
      try {
        await h.prefs.update('mentee-1', { locale: 'es' });
        await h.service.enqueue(intent(), T0);
        h.email.send.mockRejectedValueOnce(new Error(`smtp said no to ${ADDRESS}`));
        await h.service.dispatchDue(T0);
        await h.service.enqueue(intent({ eventKey: 'e2' }), T0);
        h.email.send.mockRejectedValueOnce(new DeliveryError('SMTP_REJECTED', 'permanent'));
        await h.service.dispatchDue(T0);
        await h.emit(DomainEvents.MENTORSHIP_PROPOSAL_CLOSED, proposalPayload({ status: 'bogus', closedBy: 'x' }));
      } finally {
        logs.restore();
      }
      const everything = logs.lines.join('\n') + JSON.stringify(h.metrics.increment.mock.calls);
      expect(logs.lines.some((l) => l.includes('dead-lettered'))).toBe(true);
      for (const secret of ['secret.test', 'alice', 'Nueva propuesta', 'mentorship proposal']) {
        expect(everything).not.toContain(secret);
      }
    });
  });
});
