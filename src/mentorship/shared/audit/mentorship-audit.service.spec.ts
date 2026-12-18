import { ConfigService } from '@nestjs/config';
import { MentorshipAuditService } from './mentorship-audit.service';
import { MentorshipAuditEvent } from './mentorship-audit-event.schema';

describe('MentorshipAuditService', () => {
  const ctx = {
    user: { id: 'user-1', email: 'mentor@example.com', role: 'admin' },
    requestId: 'request-123',
    tenantId: 'tenant-1',
  };

  function createHarness(previous: Partial<MentorshipAuditEvent> | null = null) {
    const saved: Record<string, unknown>[] = [];
    const model: any = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            exec: jest.fn().mockResolvedValue(previous),
          }),
        }),
      }),
      create: jest.fn().mockImplementation(async (payload: Record<string, unknown>) => {
        saved.push(payload);
        return payload;
      }),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          limit: jest.fn().mockReturnValue({
            lean: jest.fn().mockReturnValue({
              exec: jest.fn().mockResolvedValue(saved),
            }),
          }),
        }),
      }),
    };
    const telemetry = {
      count: jest.fn(),
      warn: jest.fn(),
    };
    const config = new ConfigService({ audit: { hmacSecret: 'test-secret' } });
    const service = new MentorshipAuditService(model, telemetry as never, config);
    return { service, saved };
  }

  it('records tenant, actor, target, outcome, correlation id and time', async () => {
    const { service, saved } = createHarness();

    await service.record(ctx, {
      action: 'application.decided',
      subjectType: 'application',
      subjectId: 'app-1',
      targetType: 'mentorship_application',
      targetId: 'app-1',
      outcome: 'success',
      metadata: { status: 'accepted' },
    });

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      tenantId: 'tenant-1',
      actorId: 'user-1',
      targetType: 'mentorship_application',
      targetId: 'app-1',
      outcome: 'success',
      correlationId: 'request-123',
      previousHash: 'GENESIS',
    });
    expect(saved[0].timestamp).toBeInstanceOf(Date);
    expect(typeof saved[0].integrityHash).toBe('string');
  });

  it('extends the hash chain from the latest tenant entry', async () => {
    const { service, saved } = createHarness({
      integrityHash: 'previous-entry-hash',
    });

    await service.record(ctx, {
      action: 'application.withdrawn',
      subjectType: 'application',
      subjectId: 'app-1',
    });

    expect(saved[0].previousHash).toBe('previous-entry-hash');
  });

  it('detects tampering and rejects missing hashes', () => {
    const { service } = createHarness();
    const payload = service.computeIntegrityHash({
      action: 'application.decided',
      tenantId: 'tenant-1',
      actorId: 'user-1',
      targetId: 'app-1',
    });
    const entry = {
      action: 'application.decided',
      tenantId: 'tenant-1',
      actorId: 'user-1',
      targetId: 'app-1',
      integrityHash: payload,
    } as Partial<MentorshipAuditEvent>;

    expect(service.verify(entry)).toBe(true);
    entry.actorId = 'someone-else';
    expect(service.verify(entry)).toBe(false);
    expect(service.verify({ action: 'application.decided' })).toBe(false);
  });

  it('filters tenant audit reads and never merges tenants', async () => {
    const { service } = createHarness();
    const model = (service as unknown as { auditModel: any }).auditModel;

    await service.listForTenant('tenant-1', { actorId: 'user-1', limit: 25 });

    expect(model.find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      actorId: 'user-1',
    });
  });
});
