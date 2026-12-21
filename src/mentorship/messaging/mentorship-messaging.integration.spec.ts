import request from 'supertest';
import { EngagementStatus, ProposalStatus } from '../mentorship.constants';
import { UploadStatus } from '../../worker/upload.constants';
import { buildMessagingHarness, captureLogs, newId } from './messaging.harness.testkit';

type Harness = Awaited<ReturnType<typeof buildMessagingHarness>>;

const DAY = 24 * 60 * 60 * 1000;
const SECRET_TEXT = 'ZEBRA-PRIVATE-9f3a-content';
const key = (n: number | string) => `client-msg-${n}-abcdef`;

describe('MENTOR-101 engagement-scoped messaging (HTTP integration)', () => {
  let h: Harness;
  const http = () => request(h.app.getHttpServer());
  const as = (sub: string, role = 'student') => ({ Authorization: `Bearer ${h.token(sub, role)}` });

  async function openThread(user = 'mentee-1', scope?: { proposal: { _id: unknown } }) {
    const s = scope ?? h.seedScope();
    const res = await http()
      .post('/mentorship/messaging/threads')
      .set(as(user))
      .send({ proposalId: String(s.proposal._id) });
    expect(res.status).toBe(200);
    return { threadId: res.body.data.id as string, scope: s };
  }
  const send = (threadId: string, user: string, body: object) =>
    http().post(`/mentorship/messaging/threads/${threadId}/messages`).set(as(user)).send(body);

  beforeEach(async () => {
    h = await buildMessagingHarness();
  });
  afterEach(async () => {
    await h.close();
  });

  describe('authentication and opening a thread', () => {
    it('rejects requests without a token', async () => {
      await http().get('/mentorship/messaging/threads').expect(401);
      await http().post('/mentorship/messaging/threads').send({}).expect(401);
    });

    it('opens a thread for a participant, idempotently', async () => {
      const s = h.seedScope();
      const a = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: String(s.proposal._id) });
      const b = await http().post('/mentorship/messaging/threads').set(as('mentor-1', 'tutor')).send({ proposalId: String(s.proposal._id) });
      expect(a.body.data.id).toBe(b.body.data.id);
      expect(h.models.threads.docs).toHaveLength(1);
      expect(a.body.data).toMatchObject({ status: 'open', writable: true, mentorId: 'mentor-1', menteeId: 'mentee-1' });
    });

    it('can open by engagement id and attaches the engagement to the same thread', async () => {
      const pending = h.seedScope();
      const first = await openThread('mentee-1', pending);
      // proposal activates into an engagement
      h.models.proposals.docs[0].status = ProposalStatus.ACCEPTED;
      const eng = h.models.engagements.seed({ proposalId: String(pending.proposal._id), status: EngagementStatus.ACTIVE });
      const res = await http().post('/mentorship/messaging/threads').set(as('mentor-1', 'tutor')).send({ engagementId: String(eng._id) });
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(first.threadId);
      expect(res.body.data.engagementId).toBe(String(eng._id));
      expect(res.body.data.writable).toBe(true);
    });

    it('refuses nonmembers with a generic 404 and creates nothing', async () => {
      const s = h.seedScope();
      const res = await http().post('/mentorship/messaging/threads').set(as('stranger')).send({ proposalId: String(s.proposal._id) });
      expect(res.status).toBe(404);
      expect(res.body.errorCode).toBe('MENTOR_MSG_SCOPE_NOT_FOUND');
      expect(h.models.threads.docs).toHaveLength(0);
    });

    it('refuses even admins and coordinators who are not participants', async () => {
      const s = h.seedScope();
      const res = await http().post('/mentorship/messaging/threads').set(as('admin-1', 'admin')).send({ proposalId: String(s.proposal._id) });
      expect(res.status).toBe(404);
    });

    it.each([
      ['neither id', {}],
      ['malformed id', { proposalId: 'nope' }],
      ['unknown field', { proposalId: newId(), extra: 1 }],
    ])('400 for %s', async (_n, body) => {
      const res = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send(body);
      expect(res.status).toBe(400);
    });

    it('400 when both proposalId and engagementId are sent', async () => {
      const res = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: newId(), engagementId: newId() });
      expect(res.status).toBe(400);
    });

    it('refuses to open a thread for a closed scope, but returns an existing one', async () => {
      const closed = h.seedScope({ status: ProposalStatus.REJECTED, closedAt: new Date() });
      const res = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: String(closed.proposal._id) });
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('MENTOR_MSG_SCOPE_NOT_ACTIVE');

      const live = await openThread();
      h.models.proposals.docs[h.models.proposals.docs.length - 1].status = ProposalStatus.WITHDRAWN;
      h.models.proposals.docs[h.models.proposals.docs.length - 1].closedAt = new Date();
      const again = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: String(live.scope.proposal._id) });
      expect(again.status).toBe(200);
      expect(again.body.data.writable).toBe(false);
    });

    it('concurrent first opens create exactly one thread', async () => {
      const s = h.seedScope();
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: String(s.proposal._id) })),
      );
      expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);
      expect(h.models.threads.docs).toHaveLength(1);
    });
  });

  describe('sending and reading', () => {
    it('stores messages in stable sequence order and pages forward', async () => {
      const { threadId } = await openThread();
      for (let i = 1; i <= 5; i += 1) {
        const r = await send(threadId, i % 2 ? 'mentee-1' : 'mentor-1', { clientMessageId: key(i), body: `m${i}` });
        expect(r.status).toBe(201);
        expect(r.body.data.message.seq).toBe(i);
      }
      const p1 = await http().get(`/mentorship/messaging/threads/${threadId}/messages?limit=2`).set(as('mentee-1'));
      expect(p1.body.data.items.map((m: { body: string }) => m.body)).toEqual(['m1', 'm2']);
      expect(p1.body.data).toMatchObject({ hasMore: true, nextAfterSeq: 2 });
      const p2 = await http().get(`/mentorship/messaging/threads/${threadId}/messages?limit=10&afterSeq=2`).set(as('mentor-1', 'tutor'));
      expect(p2.body.data.items.map((m: { seq: number }) => m.seq)).toEqual([3, 4, 5]);
      expect(p2.body.data.hasMore).toBe(false);
      expect(p2.body.data.items[0].mine).toBe(false);
    });

    it('allocates unique sequential numbers under concurrent sends', async () => {
      const { threadId } = await openThread();
      const out = await Promise.all(
        Array.from({ length: 12 }, (_v, i) => send(threadId, i % 2 ? 'mentor-1' : 'mentee-1', { clientMessageId: key(i), body: `c${i}` })),
      );
      expect(out.every((r) => r.status === 201)).toBe(true);
      const seqs = out.map((r) => r.body.data.message.seq).sort((a, b) => a - b);
      expect(seqs).toEqual(Array.from({ length: 12 }, (_v, i) => i + 1));
    });

    it('retry with the same clientMessageId does not duplicate and is flagged replayed', async () => {
      const { threadId } = await openThread();
      const first = await send(threadId, 'mentee-1', { clientMessageId: key('a'), body: 'hello' });
      const retry = await send(threadId, 'mentee-1', { clientMessageId: key('a'), body: 'hello' });
      expect(first.body.data.replayed).toBe(false);
      expect(retry.body.data.replayed).toBe(true);
      expect(retry.body.data.message.id).toBe(first.body.data.message.id);
      expect(h.models.messages.docs).toHaveLength(1);
    });

    it('simultaneous identical retries create one message', async () => {
      const { threadId } = await openThread();
      const rs = await Promise.all([1, 2, 3].map(() => send(threadId, 'mentee-1', { clientMessageId: key('same'), body: 'once' })));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect(h.models.messages.docs).toHaveLength(1);
      expect(new Set(rs.map((r) => r.body.data.message.id)).size).toBe(1);
    });

    it('409 when a key is reused for different content', async () => {
      const { threadId } = await openThread();
      await send(threadId, 'mentee-1', { clientMessageId: key('a'), body: 'one' });
      const res = await send(threadId, 'mentee-1', { clientMessageId: key('a'), body: 'two' });
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('MENTOR_MSG_IDEMPOTENCY_CONFLICT');
    });

    it('the same key from the other participant is a different message', async () => {
      const { threadId } = await openThread();
      const a = await send(threadId, 'mentee-1', { clientMessageId: key('a'), body: 'x' });
      const b = await send(threadId, 'mentor-1', { clientMessageId: key('a'), body: 'y' });
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(h.models.messages.docs).toHaveLength(2);
    });

    it('normalizes text (NFC, CRLF, trim) before hashing and storing', async () => {
      const { threadId } = await openThread();
      const r = await send(threadId, 'mentee-1', { clientMessageId: key('n'), body: '  cafe\u0301\r\nline2  ' });
      expect(r.body.data.message.body).toBe('caf\u00e9\nline2');
    });
  });

  describe('validation', () => {
    it.each([
      ['missing clientMessageId', { body: 'hi' }],
      ['short clientMessageId', { clientMessageId: 'short', body: 'hi' }],
      ['bad characters in clientMessageId', { clientMessageId: 'bad key with spaces!', body: 'hi' }],
      ['non-string body', { clientMessageId: key(1), body: 42 }],
      ['object body', { clientMessageId: key(1), body: { a: 1 } }],
      ['array body', { clientMessageId: key(1), body: ['x'] }],
      ['boolean body', { clientMessageId: key(1), body: true }],
      ['control character in body', { clientMessageId: key(1), body: 'a\u0000b' }],
      ['bidi override in body', { clientMessageId: key(1), body: 'a\u202Eb' }],
      ['body over 4000 characters', { clientMessageId: key(1), body: 'x'.repeat(4001) }],
      ['url smuggled as a field', { clientMessageId: key(1), body: 'hi', url: 'https://evil.example/x' }],
      ['attachment objects instead of ids', { clientMessageId: key(1), attachments: [{ url: 'https://x' }] }],
      ['malformed attachment id', { clientMessageId: key(1), attachmentIds: ['nope'] }],
      ['duplicate attachment ids', { clientMessageId: key(1), attachmentIds: ['6b26284635d54aa9057c920a', '6b26284635d54aa9057c920a'] }],
    ])('400 for %s', async (_n, body) => {
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', body);
      expect(res.status).toBe(400);
      expect(h.models.messages.docs).toHaveLength(0);
    });

    it('400 for more than 3 attachments', async () => {
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), attachmentIds: [newId(), newId(), newId(), newId()] });
      expect(res.status).toBe(400);
    });

    it('accepts exactly 4000 characters counted as code points', async () => {
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: '😀'.repeat(4000) });
      expect(res.status).toBe(201);
    });

    it('422 MENTOR_MSG_EMPTY for blank text and no attachment', async () => {
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: '   ' });
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('MENTOR_MSG_EMPTY');
    });

    it('400 for a bad afterSeq or limit', async () => {
      const { threadId } = await openThread();
      await http().get(`/mentorship/messaging/threads/${threadId}/messages?afterSeq=-1`).set(as('mentee-1')).expect(400);
      await http().get(`/mentorship/messaging/threads/${threadId}/messages?limit=1000`).set(as('mentee-1')).expect(400);
    });
  });

  describe('authorization is deny-by-default', () => {
    it('nonmembers cannot read, send, get, or flag, and all answers look like "not found"', async () => {
      const { threadId } = await openThread();
      const m = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: SECRET_TEXT });
      const missing = newId();
      const probes = [
        http().get(`/mentorship/messaging/threads/${threadId}`).set(as('stranger')),
        http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('stranger')),
        send(threadId, 'stranger', { clientMessageId: key(2), body: 'hi' }),
        http().post(`/mentorship/messaging/threads/${threadId}/messages/${m.body.data.message.id}/flags`).set(as('stranger')).send({ reasonCode: 'spam' }),
        http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('admin-1', 'admin')),
        http().get(`/mentorship/messaging/threads/${missing}`).set(as('stranger')),
        http().get(`/mentorship/messaging/threads/not-an-id`).set(as('stranger')),
      ];
      const results = await Promise.all(probes);
      for (const r of results) {
        expect(r.status).toBe(404);
        expect(r.body.errorCode).toBe('MENTOR_MSG_THREAD_NOT_FOUND');
        expect(JSON.stringify(r.body)).not.toContain(SECRET_TEXT);
      }
      expect(h.models.messages.docs).toHaveLength(1);
    });

    it('lists only my own threads', async () => {
      await openThread('mentee-1', h.seedScope({ mentor: 'mentor-1', mentee: 'mentee-1' }));
      await openThread('mentee-2', h.seedScope({ mentor: 'mentor-2', mentee: 'mentee-2' }));
      const res = await http().get('/mentorship/messaging/threads').set(as('mentee-1'));
      expect(res.body.data.items).toHaveLength(1);
      const none = await http().get('/mentorship/messaging/threads').set(as('stranger'));
      expect(none.body.data.items).toHaveLength(0);
    });

    it('denies when the thread row disagrees with the proposal participants', async () => {
      const { threadId } = await openThread();
      h.models.threads.docs[0].mentorId = 'someone-else';
      const res = await http().get(`/mentorship/messaging/threads/${threadId}`).set(as('mentee-1'));
      expect(res.status).toBe(404);
    });

    it('denies when the proposal behind a thread is gone', async () => {
      const { threadId } = await openThread();
      h.models.proposals.docs.length = 0;
      await http().get(`/mentorship/messaging/threads/${threadId}`).set(as('mentee-1')).expect(404);
    });

    it('rejects a participant who has blocked or been blocked', async () => {
      await h.close();
      h = await buildMessagingHarness({ blocked: () => true });
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'hi' });
      expect(res.status).toBe(422);
      expect(h.models.messages.docs).toHaveLength(0);
    });
  });

  describe('closed-thread policy', () => {
    it.each([
      ProposalStatus.REJECTED,
      ProposalStatus.WITHDRAWN,
      ProposalStatus.EXPIRED,
      ProposalStatus.SUPERSEDED,
    ])('409 on send once the proposal is %s, reads still work', async (status) => {
      const { threadId } = await openThread();
      await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'before' });
      h.models.proposals.docs[0].status = status;
      h.models.proposals.docs[0].closedAt = new Date();
      const res = await send(threadId, 'mentor-1', { clientMessageId: key(2), body: 'after' });
      expect(res.status).toBe(409);
      expect(res.body.errorCode).toBe('MENTOR_MSG_THREAD_CLOSED');
      expect(res.body.details).toEqual({ reason: 'proposal_closed' });
      const read = await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentee-1'));
      expect(read.status).toBe(200);
      expect(read.body.data.items).toHaveLength(1);
      expect(h.models.threads.docs[0]).toMatchObject({ status: 'closed', closedReason: 'proposal_closed' });
    });

    it('closes when the engagement ends, and when an accepted proposal has no engagement', async () => {
      const ended = h.seedScope({ status: ProposalStatus.ACCEPTED, engagement: EngagementStatus.ENDED });
      const t1 = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: String(ended.proposal._id) });
      expect(t1.status).toBe(409);
      const orphan = h.seedScope({ status: ProposalStatus.ACCEPTED, engagement: null });
      const t2 = await http().post('/mentorship/messaging/threads').set(as('mentee-1')).send({ proposalId: String(orphan.proposal._id) });
      expect(t2.status).toBe(409);
    });

    it('stays writable while the engagement is active', async () => {
      const s = h.seedScope({ status: ProposalStatus.ACCEPTED, engagement: EngagementStatus.ACTIVE });
      const { threadId } = await openThread('mentee-1', s);
      const res = await send(threadId, 'mentor-1', { clientMessageId: key(1), body: 'ok' });
      expect(res.status).toBe(201);
    });

    it('a retry of an already-accepted message still succeeds after close', async () => {
      const { threadId } = await openThread();
      await send(threadId, 'mentee-1', { clientMessageId: key('r'), body: 'sent' });
      h.models.proposals.docs[0].status = ProposalStatus.WITHDRAWN;
      h.models.proposals.docs[0].closedAt = new Date();
      const retry = await send(threadId, 'mentee-1', { clientMessageId: key('r'), body: 'sent' });
      expect(retry.status).toBe(201);
      expect(retry.body.data.replayed).toBe(true);
      const fresh = await send(threadId, 'mentee-1', { clientMessageId: key('new'), body: 'new' });
      expect(fresh.status).toBe(409);
    });

    it('410 after the read-only window, anchored to when the scope really closed', async () => {
      const { threadId } = await openThread();
      h.models.proposals.docs[0].status = ProposalStatus.EXPIRED;
      h.models.proposals.docs[0].closedAt = new Date(Date.now() - 31 * DAY);
      const res = await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentee-1'));
      expect(res.status).toBe(410);
      expect(res.body.errorCode).toBe('MENTOR_MSG_THREAD_EXPIRED');
      h.models.proposals.docs[0].closedAt = new Date(Date.now() - 29 * DAY);
      await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentee-1')).expect(200);
    });

    it('a concurrent close beats an in-flight send (no message lands on a closed thread)', async () => {
      const { threadId } = await openThread();
      h.models.threads.docs[0].status = 'closed';
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'late' });
      expect(res.status).toBe(409);
      expect(h.models.messages.docs).toHaveLength(0);
    });
  });

  describe('kill switch', () => {
    it('503 for sending, reads unaffected, nonmembers still see 404', async () => {
      await h.close();
      h = await buildMessagingHarness({ env: { MENTORSHIP_MESSAGING_ENABLED: 'false' } });
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'x' });
      expect(res.status).toBe(503);
      expect(res.body.errorCode).toBe('MENTOR_MSG_DISABLED');
      await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentee-1')).expect(200);
      const stranger = await send(threadId, 'stranger', { clientMessageId: key(2), body: 'x' });
      expect(stranger.status).toBe(404);
    });
  });

  describe('attachment policy', () => {
    it('stores a safe reference only: no storage key, no url', async () => {
      const { threadId } = await openThread();
      const up = h.seedUpload({ owner: 'mentee-1' });
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), attachmentIds: [String(up._id)] });
      expect(res.status).toBe(201);
      expect(res.body.data.message.attachments).toEqual([
        { uploadId: String(up._id), name: 'notes.pdf', mimeType: 'application/pdf', sizeBytes: 1000 },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('SECRET/STORAGE/KEY');
      const read = await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentor-1', 'tutor'));
      expect(JSON.stringify(read.body)).not.toContain('SECRET/STORAGE/KEY');
      expect(JSON.stringify(read.body)).not.toContain('sha256');
    });

    it.each([
      ['someone else\'s upload', (h2: Harness) => h2.seedUpload({ owner: 'mentor-1' }), 'not_found'],
      ['an upload still scanning', (h2: Harness) => h2.seedUpload({ owner: 'mentee-1', status: UploadStatus.PENDING }), 'not_clean'],
      ['a disallowed type', (h2: Harness) => h2.seedUpload({ owner: 'mentee-1', mime: 'application/zip' }), 'type_not_allowed'],
      ['an oversized file', (h2: Harness) => h2.seedUpload({ owner: 'mentee-1', size: 10 * 1024 * 1024 + 1 }), 'too_large'],
    ])('422 for %s', async (_n, seed, reason) => {
      const { threadId } = await openThread();
      const up = seed(h);
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), attachmentIds: [String(up._id)] });
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('MENTOR_MSG_ATTACHMENT_REJECTED');
      expect(res.body.details.attachments[0].reason).toBe(reason);
      expect(h.models.messages.docs).toHaveLength(0);
    });

    it('422 for an upload id that does not exist, same reason as not-yours', async () => {
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), attachmentIds: [newId()] });
      expect(res.status).toBe(422);
      expect(res.body.details.attachments[0].reason).toBe('not_found');
    });

    it('allows an attachment with no text', async () => {
      const { threadId } = await openThread();
      const up = h.seedUpload({ owner: 'mentee-1', mime: 'image/png', name: 'a.png' });
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), attachmentIds: [String(up._id)] });
      expect(res.status).toBe(201);
      expect(res.body.data.message.body).toBe('');
    });
  });

  describe('moderation hooks and reports', () => {
    it('a rejecting hook blocks the message and returns only the stable code', async () => {
      await h.close();
      h = await buildMessagingHarness({
        hooks: [{ name: 'links', screen: (i) => (i.body.includes('BAD') ? { action: 'reject', code: 'off_platform_contact' } : { action: 'allow' }) }],
      });
      const { threadId } = await openThread();
      const res = await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'BAD stuff ' + SECRET_TEXT });
      expect(res.status).toBe(422);
      expect(res.body.errorCode).toBe('MENTOR_MSG_REJECTED_BY_POLICY');
      expect(res.body.details).toEqual({ code: 'off_platform_contact' });
      expect(JSON.stringify(res.body)).not.toContain(SECRET_TEXT);
      expect(h.models.messages.docs).toHaveLength(0);
      expect((await send(threadId, 'mentee-1', { clientMessageId: key(2), body: 'fine' })).status).toBe(201);
    });

    it('a flagging hook accepts the message and queues it for review', async () => {
      await h.close();
      h = await buildMessagingHarness({ hooks: [{ name: 'risk', screen: () => ({ action: 'flag', code: 'possible_risk' }) }] });
      const { threadId } = await openThread();
      expect((await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'x' })).status).toBe(201);
      expect(h.models.flags.docs[0]).toMatchObject({ source: 'hook', reporterId: 'system:hook:risk', reasonCode: 'possible_risk', status: 'open' });
      expect(h.models.messages.docs[0].flagged).toBe(true);
    });

    it('a crashing hook never blocks sending: fails open, flags, counts the error', async () => {
      await h.close();
      h = await buildMessagingHarness({ hooks: [{ name: 'down', screen: () => { throw new Error('boom ' + SECRET_TEXT); } }] });
      const { threadId } = await openThread();
      expect((await send(threadId, 'mentee-1', { clientMessageId: key(1), body: 'x' })).status).toBe(201);
      expect(h.models.flags.docs[0].reasonCode).toBe('moderation_unavailable');
      expect(h.metrics.increment).toHaveBeenCalledWith('mentorship_messaging_hook_errors_total', { hook: 'down' }, 1);
    });

    it('participants can report the other side, once, and not themselves', async () => {
      const { threadId } = await openThread();
      const m = await send(threadId, 'mentor-1', { clientMessageId: key(1), body: 'rude' });
      const id = m.body.data.message.id;
      const url = `/mentorship/messaging/threads/${threadId}/messages/${id}/flags`;
      const a = await http().post(url).set(as('mentee-1')).send({ reasonCode: 'harassment', note: 'n' });
      const b = await http().post(url).set(as('mentee-1')).send({ reasonCode: 'harassment', note: 'n' });
      expect(a.status).toBe(200);
      expect(b.body.data.id).toBe(a.body.data.id);
      expect(h.models.flags.docs).toHaveLength(1);
      const own = await http().post(url).set(as('mentor-1', 'tutor')).send({ reasonCode: 'spam' });
      expect(own.status).toBe(422);
      expect(own.body.errorCode).toBe('MENTOR_MSG_CANNOT_FLAG_OWN');
      await http().post(url).set(as('mentee-1')).send({ reasonCode: 'nonsense' }).expect(400);
      await http().post(`/mentorship/messaging/threads/${threadId}/messages/${newId()}/flags`).set(as('mentee-1')).send({ reasonCode: 'spam' }).expect(404);
    });

    it('moderators see flagged content; participants and others get 403', async () => {
      const { threadId } = await openThread();
      const m = await send(threadId, 'mentor-1', { clientMessageId: key(1), body: SECRET_TEXT });
      await send(threadId, 'mentor-1', { clientMessageId: key(2), body: 'unflagged-other' });
      await http().post(`/mentorship/messaging/threads/${threadId}/messages/${m.body.data.message.id}/flags`).set(as('mentee-1')).send({ reasonCode: 'unsafe' });

      await http().get('/mentorship/messaging/moderation/flags').set(as('mentee-1')).expect(403);
      await http().get('/mentorship/messaging/moderation/flags').set(as('mentor-1', 'tutor')).expect(403);
      const ok = await http().get('/mentorship/messaging/moderation/flags').set(as('mod-1', 'moderator'));
      expect(ok.status).toBe(200);
      expect(ok.body.data.items).toHaveLength(1);
      expect(ok.body.data.items[0].message.body).toBe(SECRET_TEXT);
      expect(JSON.stringify(ok.body)).not.toContain('unflagged-other');
    });

    it('hide shows a tombstone to participants; repeats are idempotent; a different verdict is 409', async () => {
      const { threadId } = await openThread();
      const m = await send(threadId, 'mentor-1', { clientMessageId: key(1), body: SECRET_TEXT });
      await http().post(`/mentorship/messaging/threads/${threadId}/messages/${m.body.data.message.id}/flags`).set(as('mentee-1')).send({ reasonCode: 'unsafe' });
      const flagId = h.models.flags.docs[0]._id.toString();
      const url = `/mentorship/messaging/moderation/flags/${flagId}/resolve`;

      await http().post(url).set(as('mentee-1')).send({ action: 'hide' }).expect(403);
      const hide = await http().post(url).set(as('admin-1', 'admin')).send({ action: 'hide', reasonCode: 'unsafe' });
      expect(hide.status).toBe(200);
      expect(hide.body.data.status).toBe('actioned');
      const again = await http().post(url).set(as('mod-1', 'moderator')).send({ action: 'hide' });
      expect(again.status).toBe(200);
      const conflict = await http().post(url).set(as('mod-1', 'moderator')).send({ action: 'dismiss' });
      expect(conflict.status).toBe(409);
      expect(conflict.body.errorCode).toBe('MENTOR_MSG_FLAG_ALREADY_RESOLVED');

      const read = await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentee-1'));
      expect(read.body.data.items[0]).toMatchObject({ hidden: true, body: null, attachments: [] });
      expect(JSON.stringify(read.body)).not.toContain(SECRET_TEXT);
      await http().post('/mentorship/messaging/moderation/flags/not-an-id/resolve').set(as('mod-1', 'moderator')).send({ action: 'hide' }).expect(404);
      await http().post(url).set(as('mod-1', 'moderator')).send({ action: 'delete' }).expect(400);
    });
  });

  describe('content never enters logs or telemetry', () => {
    it('across success, validation, denial, closed and replay paths', async () => {
      const logs = captureLogs();
      try {
        const { threadId } = await openThread();
        const up = h.seedUpload({ owner: 'mentee-1' });
        await send(threadId, 'mentee-1', { clientMessageId: key(1), body: SECRET_TEXT, attachmentIds: [String(up._id)] });
        await send(threadId, 'mentee-1', { clientMessageId: key(1), body: SECRET_TEXT, attachmentIds: [String(up._id)] });
        await send(threadId, 'mentee-1', { clientMessageId: key(1), body: SECRET_TEXT + ' changed' });
        await send(threadId, 'mentee-1', { clientMessageId: key(3), body: SECRET_TEXT + '\u0000' });
        await send(threadId, 'stranger', { clientMessageId: key(4), body: SECRET_TEXT });
        await http().get(`/mentorship/messaging/threads/${threadId}/messages`).set(as('mentor-1', 'tutor'));
        h.models.proposals.docs[0].status = ProposalStatus.WITHDRAWN;
        h.models.proposals.docs[0].closedAt = new Date();
        await send(threadId, 'mentor-1', { clientMessageId: key(5), body: SECRET_TEXT });
      } finally {
        logs.restore();
      }
      expect(logs.lines.length).toBeGreaterThan(0);
      expect(logs.lines.join('\n')).not.toContain(SECRET_TEXT);
      expect(JSON.stringify(h.metrics.increment.mock.calls)).not.toContain(SECRET_TEXT);
      expect(h.metrics.increment.mock.calls.length).toBeGreaterThan(0);
    });
  });

  describe('retention', () => {
    it('reconcile closes idle threads using the real closure time and stamps retention', async () => {
      const { threadId } = await openThread();
      const closedAt = new Date(Date.now() - 10 * DAY);
      h.models.proposals.docs[0].status = ProposalStatus.REJECTED;
      h.models.proposals.docs[0].closedAt = closedAt;
      const r = await h.retention.reconcileOpenThreads();
      expect(r).toEqual({ checked: 1, closed: 1 });
      const t = h.models.threads.docs[0];
      expect(t.status).toBe('closed');
      expect(t.closedAt.getTime()).toBe(closedAt.getTime());
      expect(t.retentionUntil.getTime()).toBe(closedAt.getTime() + 365 * DAY);
      expect(await h.retention.reconcileOpenThreads()).toEqual({ checked: 0, closed: 0 });
      expect(threadId).toBeTruthy();
    });

    it('keeps visiting still-open threads on later passes', async () => {
      await openThread();
      expect(await h.retention.reconcileOpenThreads()).toEqual({ checked: 1, closed: 0 });
      expect(await h.retention.reconcileOpenThreads()).toEqual({ checked: 0, closed: 0 });
      expect(h.models.threads.docs[0].lastReconciledAt).toBeInstanceOf(Date);
    });

    it('purges content after retention, keeps the thread and flag rows, clears flag notes', async () => {
      const { threadId } = await openThread();
      const m = await send(threadId, 'mentor-1', { clientMessageId: key(1), body: SECRET_TEXT });
      await http().post(`/mentorship/messaging/threads/${threadId}/messages/${m.body.data.message.id}/flags`).set(as('mentee-1')).send({ reasonCode: 'spam', note: SECRET_TEXT });
      h.models.flags.docs[0].status = 'dismissed';
      Object.assign(h.models.threads.docs[0], { status: 'closed', retentionUntil: new Date(Date.now() - 1000) });
      expect(await h.retention.purgeExpired()).toEqual({ purged: 1, skippedForOpenFlags: 0 });
      expect(h.models.messages.docs).toHaveLength(0);
      expect(h.models.threads.docs[0].purgedAt).toBeInstanceOf(Date);
      expect(h.models.flags.docs[0].note).toBeNull();
      expect(await h.retention.purgeExpired()).toEqual({ purged: 0, skippedForOpenFlags: 0 });
    });

    it('never purges evidence that a moderator has not reviewed', async () => {
      const { threadId } = await openThread();
      const m = await send(threadId, 'mentor-1', { clientMessageId: key(1), body: 'evidence' });
      await http().post(`/mentorship/messaging/threads/${threadId}/messages/${m.body.data.message.id}/flags`).set(as('mentee-1')).send({ reasonCode: 'unsafe' });
      Object.assign(h.models.threads.docs[0], { status: 'closed', retentionUntil: new Date(Date.now() - 1000) });
      expect(await h.retention.purgeExpired()).toEqual({ purged: 0, skippedForOpenFlags: 1 });
      expect(h.models.messages.docs).toHaveLength(1);
    });

    it('does not purge before retention elapses', async () => {
      await openThread();
      Object.assign(h.models.threads.docs[0], { status: 'closed', retentionUntil: new Date(Date.now() + DAY) });
      expect(await h.retention.purgeExpired()).toEqual({ purged: 0, skippedForOpenFlags: 0 });
    });
  });
});
