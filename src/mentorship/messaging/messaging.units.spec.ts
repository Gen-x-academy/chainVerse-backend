import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EngagementStatus, ProposalStatus } from '../mentorship.constants';
import { SendMessageDto } from './dto/messaging.dto';
import { MessageModerationRunner, MessageModerationHook } from './message-moderation';
import { evaluateScope } from './messaging-access.policy';
import { loadMessagingSettings, ThreadCloseReason } from './messaging.constants';
import { normalizeBody, payloadHash } from './mentorship-messaging.service';

const NOW = new Date('2026-12-19T00:00:00Z');
const T1 = new Date('2026-12-01T00:00:00Z');
const T2 = new Date('2026-12-10T00:00:00Z');

describe('evaluateScope', () => {
  const base = { closedAt: null, updatedAt: T1 };

  it.each([ProposalStatus.PENDING, ProposalStatus.ACTIVATING])('is active while the proposal is %s', (status) => {
    expect(evaluateScope({ ...base, status }, null, NOW)).toEqual({ active: true, closeReason: null, closedAt: null });
  });

  it('is active for an accepted proposal with an active engagement', () => {
    expect(evaluateScope({ ...base, status: ProposalStatus.ACCEPTED }, { status: EngagementStatus.ACTIVE, updatedAt: T2 }, NOW).active).toBe(true);
  });

  it('closes at the engagement end time when the engagement ended', () => {
    expect(evaluateScope({ ...base, status: ProposalStatus.ACCEPTED }, { status: EngagementStatus.ENDED, updatedAt: T2 }, NOW)).toEqual({
      active: false,
      closeReason: ThreadCloseReason.ENGAGEMENT_ENDED,
      closedAt: T2,
    });
  });

  it('fails closed for an accepted proposal with no engagement', () => {
    expect(evaluateScope({ ...base, status: ProposalStatus.ACCEPTED }, null, NOW)).toMatchObject({
      active: false,
      closeReason: ThreadCloseReason.SCOPE_MISSING,
      closedAt: T1,
    });
  });

  it.each([ProposalStatus.REJECTED, ProposalStatus.WITHDRAWN, ProposalStatus.EXPIRED, ProposalStatus.SUPERSEDED])(
    'closes at the proposal closedAt when %s, falling back to updatedAt then now',
    (status) => {
      expect(evaluateScope({ closedAt: T2, updatedAt: T1, status }, null, NOW)).toMatchObject({ active: false, closedAt: T2, closeReason: ThreadCloseReason.PROPOSAL_CLOSED });
      expect(evaluateScope({ closedAt: null, updatedAt: T1, status }, null, NOW).closedAt).toBe(T1);
      expect(evaluateScope({ closedAt: null, updatedAt: undefined, status }, null, NOW).closedAt).toBe(NOW);
    },
  );

  it('fails closed on an unknown status', () => {
    expect(evaluateScope({ ...base, status: 'mystery' as ProposalStatus }, null, NOW).active).toBe(false);
  });
});

describe('loadMessagingSettings', () => {
  const cfg = (env: Record<string, unknown>) => ({ get: (k: string) => env[k] }) as never;

  it('uses safe defaults', () => {
    expect(loadMessagingSettings(cfg({}))).toEqual({ sendEnabled: true, readOnlyDays: 30, retentionDays: 365 });
  });
  it('only an explicit "false" disables sending', () => {
    expect(loadMessagingSettings(cfg({ MENTORSHIP_MESSAGING_ENABLED: 'false' })).sendEnabled).toBe(false);
    expect(loadMessagingSettings(cfg({ MENTORSHIP_MESSAGING_ENABLED: 'nope' })).sendEnabled).toBe(true);
  });
  it('ignores junk and never lets retention fall below the read window', () => {
    expect(loadMessagingSettings(cfg({ MENTORSHIP_MESSAGING_READ_ONLY_DAYS: 'abc', MENTORSHIP_MESSAGING_RETENTION_DAYS: {} }))).toMatchObject({ readOnlyDays: 30, retentionDays: 365 });
    expect(loadMessagingSettings(cfg({ MENTORSHIP_MESSAGING_READ_ONLY_DAYS: '90', MENTORSHIP_MESSAGING_RETENTION_DAYS: '10' })).retentionDays).toBe(90);
    expect(loadMessagingSettings(cfg({ MENTORSHIP_MESSAGING_READ_ONLY_DAYS: '-5' })).readOnlyDays).toBe(30);
    expect(loadMessagingSettings(cfg({ MENTORSHIP_MESSAGING_READ_ONLY_DAYS: '0' })).readOnlyDays).toBe(0);
  });
});

describe('normalizeBody and payloadHash', () => {
  it('normalizes to NFC, LF and trims', () => {
    expect(normalizeBody(' e\u0301\r\nx\ry ')).toBe('\u00e9\nx\ny');
    expect(normalizeBody(undefined)).toBe('');
  });
  it('hash ignores attachment order but not content', () => {
    expect(payloadHash('a', ['2', '1'])).toBe(payloadHash('a', ['1', '2']));
    expect(payloadHash('a', [])).not.toBe(payloadHash('b', []));
    expect(payloadHash('a', ['1'])).not.toBe(payloadHash('a', []));
  });
});

describe('MessageModerationRunner', () => {
  const telemetry = { count: jest.fn() } as never;
  const input = { threadId: 't', senderId: 's', recipientId: 'r', body: 'x', attachmentCount: 0 };
  const hook = (name: string, fn: MessageModerationHook['screen']): MessageModerationHook => ({ name, screen: fn });

  it('allows when there are no hooks', async () => {
    expect(await new MessageModerationRunner(telemetry, []).screen(input)).toEqual({ rejected: null, flags: [] });
    expect(await new MessageModerationRunner(telemetry).screen(input)).toEqual({ rejected: null, flags: [] });
  });
  it('first reject wins and later hooks do not run', async () => {
    const later = jest.fn();
    const out = await new MessageModerationRunner(telemetry, [
      hook('a', () => ({ action: 'flag', code: 'maybe' })),
      hook('b', () => ({ action: 'reject', code: 'no_way' })),
      hook('c', later),
    ]).screen(input);
    expect(out.rejected).toEqual({ hook: 'b', code: 'no_way' });
    expect(out.flags).toEqual([{ hook: 'a', code: 'maybe' }]);
    expect(later).not.toHaveBeenCalled();
  });
  it('replaces malformed codes so free text can never reach the client', async () => {
    const out = await new MessageModerationRunner(telemetry, [hook('a', () => ({ action: 'reject', code: 'Contains Message Text!' }))]).screen(input);
    expect(out.rejected?.code).toBe('policy_violation');
    const f = await new MessageModerationRunner(telemetry, [hook('a', () => ({ action: 'flag', code: '<script>' }))]).screen(input);
    expect(f.flags[0].code).toBe('flagged');
  });
  it('treats an unknown decision or a throw as unavailable, not as a rejection', async () => {
    const out = await new MessageModerationRunner(telemetry, [
      hook('a', () => ({ action: 'explode' }) as never),
      hook('b', () => Promise.reject(new Error('down'))),
      hook('c', () => undefined as never),
    ]).screen(input);
    expect(out.rejected).toBeNull();
    expect(out.flags.map((f) => f.code)).toEqual(['moderation_unavailable', 'moderation_unavailable', 'moderation_unavailable']);
  });
  it('sanitizes hook names used as metric labels', async () => {
    const t = { count: jest.fn() };
    await new MessageModerationRunner(t as never, [hook('Bad Name/!', () => { throw new Error('x'); })]).screen(input);
    expect(t.count).toHaveBeenCalledWith('mentorship_messaging_hook_errors_total', { hook: 'Bad_Name__' });
  });
});

describe('SendMessageDto validation (class-validator, no HTTP)', () => {
  const run = async (o: object) => validate(plainToInstance(SendMessageDto, o), { whitelist: true, forbidNonWhitelisted: true });

  it('accepts a minimal valid payload', async () => {
    expect(await run({ clientMessageId: 'abcdefgh', body: 'hi' })).toHaveLength(0);
  });
  it('reports clear, value-free messages for a bad payload', async () => {
    const errors = await run({ clientMessageId: 'x', body: 'secret\u0000text', extra: 1 });
    expect(errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(errors.map((e) => e.constraints))).not.toContain('secret');
  });
});
