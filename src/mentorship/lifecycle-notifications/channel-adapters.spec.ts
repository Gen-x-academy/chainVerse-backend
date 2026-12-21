import { EmailChannelAdapter, DeliveryError } from './channel-adapters';

const config = (values: Record<string, unknown>) => ({ get: (k: string) => values[k] }) as never;
const FULL = { 'smtp.host': 'h', 'smtp.port': 587, 'email.user': 'u', 'email.pass': 'p' };
const message = { dedupeKey: 'k', kind: 'proposal.created', recipientId: 'r', title: 'T', body: 'B', refs: {} };

describe('EmailChannelAdapter', () => {
  it.each(Object.keys(FULL))('is unavailable when %s is missing, because EmailService would silently skip the send', (missing) => {
    const values = { ...FULL, [missing]: undefined };
    expect(new EmailChannelAdapter({ send: jest.fn() } as never, config(values)).isAvailable()).toBe(false);
  });

  it('is available only with the full SMTP configuration', () => {
    expect(new EmailChannelAdapter({ send: jest.fn() } as never, config(FULL)).isAvailable()).toBe(true);
    expect(new EmailChannelAdapter({ send: jest.fn() } as never, config({})).isAvailable()).toBe(false);
  });

  it('refuses to send without a destination address, and never calls the provider', async () => {
    const email = { send: jest.fn() };
    const adapter = new EmailChannelAdapter(email as never, config(FULL));
    await expect(adapter.send(message)).rejects.toMatchObject({ code: 'NO_ADDRESS', kind: 'permanent' });
    expect(email.send).not.toHaveBeenCalled();
  });

  it('sends title and body to the address, and converts provider errors to coded failures', async () => {
    const email = { send: jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Object.assign(new Error('bob@x.test'), { responseCode: 550 })) };
    const adapter = new EmailChannelAdapter(email as never, config(FULL));
    await adapter.send({ ...message, to: 'a@b.test' });
    expect(email.send).toHaveBeenCalledWith('a@b.test', 'T', 'B');
    const err = await adapter.send({ ...message, to: 'a@b.test' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DeliveryError);
    expect(err).toMatchObject({ code: 'SMTP_REJECTED', kind: 'permanent', message: 'SMTP_REJECTED' });
  });
});
