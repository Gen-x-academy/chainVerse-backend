import { CharterAmendmentsAuditService } from './charter-amendments-audit.service';
import { CharterAmendmentsRepository } from './charter-amendments.repository';
import { CharterAmendmentsService } from './charter-amendments.service';
import {
  AmendmentStatus,
  CharterAmendmentsActor,
  CharterProjectRole,
  CharterSection,
} from './charter-amendments.types';
import { ProposeCharterAmendmentDto } from './dto/charter-amendments.dto';

const TENANT = 'tenant-a';
const CHARTER = 'charter-1';
const today = () => new Date().toISOString().slice(0, 10);
const future = () =>
  new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);

const actor = (
  actorId: string,
  roles: string[] = ['student'],
  tenantId = TENANT,
): CharterAmendmentsActor => ({ actorId, tenantId, roles });

const admin = actor('admin-1', ['admin']);
const owner = actor('owner-1');
const approver = actor('approver-1', ['tutor']);
const approver2 = actor('approver-2', ['tutor']);
const reviewer = actor('reviewer-1');
const viewer = actor('viewer-1');
const outsider = actor('outsider-1');

let keySeq = 0;
const key = () => `test-key-${++keySeq}`;

const proposal = (
  overrides: Partial<ProposeCharterAmendmentDto> = {},
): ProposeCharterAmendmentDto => ({
  idempotencyKey: key(),
  title: 'Extend timeline and update funding',
  rationale: 'Private rationale that must not leak',
  baseVersion: 3,
  changes: [
    {
      section: CharterSection.TIMELINE,
      summary: 'Move end date by one month',
      content: 'New timeline content',
    },
    {
      section: CharterSection.FUNDING,
      summary: 'Increase budget',
      content: 'Secret funding content',
    },
  ],
  requiredApprovers: ['approver-1', 'approver-2'],
  effectiveDate: today(),
  ...overrides,
});

describe('CharterAmendmentsService (CAPSTONE-052)', () => {
  let repository: CharterAmendmentsRepository;
  let audit: CharterAmendmentsAuditService;
  let service: CharterAmendmentsService;

  beforeEach(async () => {
    repository = new CharterAmendmentsRepository();
    audit = new CharterAmendmentsAuditService();
    service = new CharterAmendmentsService(repository, audit);
    await service.registerActiveCharter(admin, TENANT, CHARTER, {
      projectId: 'project-1',
      currentVersion: 3,
      members: {
        'owner-1': CharterProjectRole.OWNER,
        'approver-1': CharterProjectRole.APPROVER,
        'approver-2': CharterProjectRole.APPROVER,
        'reviewer-1': CharterProjectRole.REVIEWER,
        'viewer-1': CharterProjectRole.VIEWER,
      },
    });
  });

  it('proposes an amendment with an impact preview', async () => {
    const view = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    expect(view.status).toBe(AmendmentStatus.PROPOSED);
    expect(view.baseVersion).toBe(3);
    expect(view.proposedVersion).toBe(4);
    expect(view.impact.changedSections).toEqual([
      CharterSection.TIMELINE,
      CharterSection.FUNDING,
    ]);
    expect(view.impact.sensitiveSections).toEqual([CharterSection.FUNDING]);
    expect(view.impact.requiresTermsReacceptance).toBe(true);
    expect(view.impact.flags).toContain('terms_reacceptance_required');
    expect(view.pendingApprovers).toEqual(['approver-1', 'approver-2']);
    expect(JSON.stringify(view)).not.toContain('Private rationale');
  });

  it('rejects proposals against a stale base version', async () => {
    await expect(
      service.proposeAmendment(
        owner,
        TENANT,
        CHARTER,
        proposal({ baseVersion: 2 }),
      ),
    ).rejects.toMatchObject({ errorCode: 'BIZ_CHARTER_AMENDMENT_STALE_BASE' });
  });

  it('rejects invalid input: past effective date, duplicate sections, proposer as approver, ineligible approver', async () => {
    await expect(
      service.proposeAmendment(
        owner,
        TENANT,
        CHARTER,
        proposal({ effectiveDate: '2020-01-01' }),
      ),
    ).rejects.toMatchObject({
      errorCode: 'VAL_CHARTER_AMENDMENT_EFFECTIVE_DATE',
    });
    await expect(
      service.proposeAmendment(
        owner,
        TENANT,
        CHARTER,
        proposal({
          changes: [
            { section: CharterSection.SCOPE, summary: 'a', content: 'x' },
            { section: CharterSection.SCOPE, summary: 'b', content: 'y' },
          ],
        }),
      ),
    ).rejects.toMatchObject({ errorCode: 'VAL_INVALID_INPUT' });
    await expect(
      service.proposeAmendment(
        owner,
        TENANT,
        CHARTER,
        proposal({ requiredApprovers: ['owner-1'] }),
      ),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_SELF_APPROVAL',
    });
    await expect(
      service.proposeAmendment(
        owner,
        TENANT,
        CHARTER,
        proposal({ requiredApprovers: ['viewer-1'] }),
      ),
    ).rejects.toMatchObject({ errorCode: 'VAL_INVALID_INPUT' });
  });

  it('deny-by-default: viewer/reviewer cannot propose, outsider cannot read, cross-tenant misses', async () => {
    await expect(
      service.proposeAmendment(viewer, TENANT, CHARTER, proposal()),
    ).rejects.toMatchObject({ errorCode: 'AUTH_INSUFFICIENT_PERMISSIONS' });
    await expect(
      service.proposeAmendment(reviewer, TENANT, CHARTER, proposal()),
    ).rejects.toMatchObject({ errorCode: 'AUTH_INSUFFICIENT_PERMISSIONS' });

    const view = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    expect(() => service.getAmendment(outsider, TENANT, view.id)).toThrow(
      expect.objectContaining({ errorCode: 'RES_CHARTER_AMENDMENT_NOT_FOUND' }),
    );
    expect(() =>
      service.getAmendment(
        actor('owner-1', ['student'], 'tenant-b'),
        'tenant-b',
        view.id,
      ),
    ).toThrow(
      expect.objectContaining({ errorCode: 'RES_CHARTER_AMENDMENT_NOT_FOUND' }),
    );
    await expect(
      service.proposeAmendment(
        actor('owner-1', ['student'], 'tenant-b'),
        'tenant-b',
        CHARTER,
        proposal(),
      ),
    ).rejects.toMatchObject({ errorCode: 'RES_CHARTER_AMENDMENT_NOT_FOUND' });
  });

  it('minimises fields: viewer sees summaries only, reviewer never sees sensitive content', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    const viewerView = service.getAmendment(viewer, TENANT, proposed.id);
    expect(viewerView.changes.every((c) => c.content === undefined)).toBe(true);
    const reviewerView = service.getAmendment(reviewer, TENANT, proposed.id);
    expect(
      reviewerView.changes.find((c) => c.section === CharterSection.TIMELINE)
        ?.content,
    ).toBe('New timeline content');
    expect(
      reviewerView.changes.find((c) => c.section === CharterSection.FUNDING)
        ?.content,
    ).toBeUndefined();
    const ownerView = service.getAmendment(owner, TENANT, proposed.id);
    expect(
      ownerView.changes.find((c) => c.section === CharterSection.FUNDING)
        ?.content,
    ).toBe('Secret funding content');
  });

  it('requires every required approval; self-approval and double decisions are rejected', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    await expect(
      service.approveAmendment(owner, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_SELF_APPROVAL',
    });
    await expect(
      service.approveAmendment(reviewer, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_INSUFFICIENT_PERMISSIONS' });

    const afterFirst = await service.approveAmendment(
      approver,
      TENANT,
      proposed.id,
      {
        idempotencyKey: key(),
      },
    );
    expect(afterFirst.status).toBe(AmendmentStatus.PROPOSED);
    expect(afterFirst.pendingApprovers).toEqual(['approver-2']);

    await expect(
      service.approveAmendment(approver, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_ALREADY_DECIDED',
    });

    const approved = await service.approveAmendment(
      approver2,
      TENANT,
      proposed.id,
      {
        idempotencyKey: key(),
      },
    );
    expect(approved.status).toBe(AmendmentStatus.APPROVED);
    expect(approved.pendingApprovers).toEqual([]);
  });

  it('a single required-approver rejection rejects the amendment (terminal)', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    const rejected = await service.rejectAmendment(
      approver,
      TENANT,
      proposed.id,
      {
        idempotencyKey: key(),
        reason: 'Private rejection reason',
      },
    );
    expect(rejected.status).toBe(AmendmentStatus.REJECTED);
    expect(JSON.stringify(rejected)).not.toContain('Private rejection reason');
    await expect(
      service.approveAmendment(approver2, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION',
    });
    await expect(
      service.activateAmendment(owner, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION',
    });
  });

  it('activates on the effective date, snapshots immutably, moves head, supersedes other open amendments', async () => {
    const first = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    const second = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal({
        title: 'Scope tweak',
        changes: [
          {
            section: CharterSection.SCOPE,
            summary: 'Narrow scope',
            content: 'Scope v2',
          },
        ],
        requiredApprovers: ['approver-1'],
      }),
    );
    await service.approveAmendment(approver, TENANT, first.id, {
      idempotencyKey: key(),
    });
    await service.approveAmendment(approver2, TENANT, first.id, {
      idempotencyKey: key(),
    });

    const effective = await service.activateAmendment(owner, TENANT, first.id, {
      idempotencyKey: key(),
    });
    expect(effective.status).toBe(AmendmentStatus.EFFECTIVE);
    expect(effective.effectiveAt).toBeDefined();

    const versions = service.listVersions(owner, TENANT, CHARTER);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      version: 4,
      previousVersion: 3,
      amendmentId: first.id,
    });
    expect(Object.isFrozen(versions[0])).toBe(true);

    expect(service.getAmendment(owner, TENANT, second.id).status).toBe(
      AmendmentStatus.SUPERSEDED,
    );
    // Head moved: new proposals must base on version 4.
    await expect(
      service.proposeAmendment(owner, TENANT, CHARTER, proposal()),
    ).rejects.toMatchObject({ errorCode: 'BIZ_CHARTER_AMENDMENT_STALE_BASE' });
    // Re-activating is an invalid transition, not a duplicate version.
    await expect(
      service.activateAmendment(owner, TENANT, first.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_INVALID_TRANSITION',
    });
    expect(service.listVersions(owner, TENANT, CHARTER)).toHaveLength(1);
  });

  it('cannot activate before the effective date', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal({ effectiveDate: future(), requiredApprovers: ['approver-1'] }),
    );
    await service.approveAmendment(approver, TENANT, proposed.id, {
      idempotencyKey: key(),
    });
    await expect(
      service.activateAmendment(owner, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_NOT_YET_EFFECTIVE',
    });
  });

  it('blocks a second open amendment over the same section', async () => {
    await service.proposeAmendment(owner, TENANT, CHARTER, proposal());
    await expect(
      service.proposeAmendment(
        owner,
        TENANT,
        CHARTER,
        proposal({
          changes: [
            {
              section: CharterSection.FUNDING,
              summary: 'Other',
              content: 'Other content',
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_SECTION_CONFLICT',
    });
  });

  it('withdraws only by proposer/owner and only from open states', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    await expect(
      service.withdrawAmendment(approver, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_INSUFFICIENT_PERMISSIONS' });
    const withdrawn = await service.withdrawAmendment(
      owner,
      TENANT,
      proposed.id,
      {
        idempotencyKey: key(),
      },
    );
    expect(withdrawn.status).toBe(AmendmentStatus.WITHDRAWN);
  });

  it('stale expectedRevision is rejected with a stable code', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    await expect(
      service.approveAmendment(approver, TENANT, proposed.id, {
        idempotencyKey: key(),
        expectedRevision: 99,
      }),
    ).rejects.toMatchObject({
      errorCode: 'BIZ_CHARTER_AMENDMENT_STALE_REVISION',
    });
  });

  it('idempotency: replay returns the original, different payload conflicts, no duplicates', async () => {
    const dto = proposal();
    const first = await service.proposeAmendment(owner, TENANT, CHARTER, dto);
    const replay = await service.proposeAmendment(owner, TENANT, CHARTER, {
      ...dto,
    });
    expect(replay.id).toBe(first.id);
    expect(service.listAmendments(owner, TENANT, CHARTER)).toHaveLength(1);
    await expect(
      service.proposeAmendment(owner, TENANT, CHARTER, {
        ...dto,
        title: 'Different',
      }),
    ).rejects.toMatchObject({ errorCode: 'BIZ_IDEMPOTENCY_KEY_REUSED' });
  });

  it('concurrency: parallel approvals and parallel activation produce one winner each', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    const approvals = await Promise.allSettled([
      service.approveAmendment(approver, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
      service.approveAmendment(approver, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
      service.approveAmendment(approver2, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ]);
    expect(approvals.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(service.getAmendment(owner, TENANT, proposed.id).status).toBe(
      AmendmentStatus.APPROVED,
    );

    const activations = await Promise.allSettled([
      service.activateAmendment(owner, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
      service.activateAmendment(approver, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ]);
    expect(activations.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(service.listVersions(owner, TENANT, CHARTER)).toHaveLength(1);
  });

  it('dependency failure fails closed with 503 and the retry may succeed', async () => {
    const dto = proposal();
    const original = repository.putAmendment.bind(repository);
    let failOnce = true;
    repository.putAmendment = (record) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('store unavailable');
      }
      return original(record);
    };
    await expect(
      service.proposeAmendment(owner, TENANT, CHARTER, dto),
    ).rejects.toMatchObject({
      errorCode: 'SYS_SERVICE_UNAVAILABLE',
    });
    const retried = await service.proposeAmendment(owner, TENANT, CHARTER, {
      ...dto,
    });
    expect(retried.status).toBe(AmendmentStatus.PROPOSED);
    expect(service.listAmendments(owner, TENANT, CHARTER)).toHaveLength(1);
  });

  it('audit log contains metadata and hashes only, never private payloads', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    await service.approveAmendment(approver, TENANT, proposed.id, {
      idempotencyKey: key(),
      reason: 'Private approval reason',
    });
    const entries = service.getAudit(admin, TENANT);
    expect(entries.length).toBeGreaterThanOrEqual(3);
    const serialised = JSON.stringify(entries);
    expect(serialised).not.toContain('Private rationale');
    expect(serialised).not.toContain('Secret funding content');
    expect(serialised).not.toContain('Private approval reason');
    expect(() => service.getAudit(owner, TENANT)).toThrow(
      expect.objectContaining({ errorCode: 'AUTH_INSUFFICIENT_PERMISSIONS' }),
    );
  });

  it('idempotency keys are scoped per charter, not replayed across charters', async () => {
    await service.registerActiveCharter(admin, TENANT, 'charter-2', {
      projectId: 'project-2',
      currentVersion: 3,
      members: {
        'owner-1': CharterProjectRole.OWNER,
        'approver-1': CharterProjectRole.APPROVER,
        'approver-2': CharterProjectRole.APPROVER,
      },
    });
    const dto = proposal();
    const first = await service.proposeAmendment(owner, TENANT, CHARTER, dto);
    const second = await service.proposeAmendment(owner, TENANT, 'charter-2', {
      ...dto,
    });
    expect(second.id).not.toBe(first.id);
    expect(second.charterId).toBe('charter-2');
    expect(service.listAmendments(owner, TENANT, 'charter-2')).toHaveLength(1);
  });

  it('non-member mutations are 404, not an existence oracle', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    const notFound = { errorCode: 'RES_CHARTER_AMENDMENT_NOT_FOUND' };
    await expect(
      service.proposeAmendment(outsider, TENANT, CHARTER, proposal()),
    ).rejects.toMatchObject(notFound);
    await expect(
      service.approveAmendment(outsider, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(notFound);
    await expect(
      service.rejectAmendment(outsider, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(notFound);
    await expect(
      service.withdrawAmendment(outsider, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(notFound);
    await expect(
      service.activateAmendment(outsider, TENANT, proposed.id, {
        idempotencyKey: key(),
      }),
    ).rejects.toMatchObject(notFound);
  });

  it('inherited Object.prototype keys are not charter membership', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal(),
    );
    for (const actorId of [
      'toString',
      'constructor',
      '__proto__',
      'hasOwnProperty',
    ]) {
      expect(() =>
        service.getAmendment(actor(actorId), TENANT, proposed.id),
      ).toThrow(
        expect.objectContaining({
          errorCode: 'RES_CHARTER_AMENDMENT_NOT_FOUND',
        }),
      );
      expect(() =>
        service.listAmendments(actor(actorId), TENANT, CHARTER),
      ).toThrow(
        expect.objectContaining({
          errorCode: 'RES_CHARTER_AMENDMENT_NOT_FOUND',
        }),
      );
    }
  });

  it('returned views and idempotent replays are mutation-isolated', async () => {
    const dto = proposal();
    const first = await service.proposeAmendment(owner, TENANT, CHARTER, dto);
    first.title = 'Mutated by caller';
    first.impact.flags.push('evil_flag');
    first.impact.changedSections.push(CharterSection.DATA);

    const replay = await service.proposeAmendment(owner, TENANT, CHARTER, {
      ...dto,
    });
    expect(replay).not.toBe(first);
    expect(replay.title).toBe('Extend timeline and update funding');
    expect(replay.impact.flags).not.toContain('evil_flag');

    const fresh = service.getAmendment(owner, TENANT, first.id);
    expect(fresh.impact.flags).not.toContain('evil_flag');
    expect(fresh.impact.changedSections).toEqual([
      CharterSection.TIMELINE,
      CharterSection.FUNDING,
    ]);
  });

  it('dependency failure during a decision persists nothing and retry succeeds', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal({ requiredApprovers: ['approver-1'] }),
    );
    const original = repository.putAmendment.bind(repository);
    let failOnce = true;
    repository.putAmendment = (record) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('store unavailable');
      }
      return original(record);
    };
    const dto = { idempotencyKey: key() };
    await expect(
      service.approveAmendment(approver, TENANT, proposed.id, dto),
    ).rejects.toMatchObject({ errorCode: 'SYS_SERVICE_UNAVAILABLE' });
    const afterFailure = service.getAmendment(owner, TENANT, proposed.id);
    expect(afterFailure.status).toBe(AmendmentStatus.PROPOSED);
    expect(afterFailure.approvals).toHaveLength(0);

    const retried = await service.approveAmendment(
      approver,
      TENANT,
      proposed.id,
      dto,
    );
    expect(retried.status).toBe(AmendmentStatus.APPROVED);
    expect(retried.approvals).toHaveLength(1);
  });

  it('dependency failure during activation persists nothing and retry succeeds', async () => {
    const proposed = await service.proposeAmendment(
      owner,
      TENANT,
      CHARTER,
      proposal({ requiredApprovers: ['approver-1'] }),
    );
    await service.approveAmendment(approver, TENANT, proposed.id, {
      idempotencyKey: key(),
    });
    const commit = (
      repository as unknown as {
        commitActivation?: (...args: unknown[]) => boolean;
      }
    ).commitActivation?.bind(repository);
    let failOnce = true;
    (
      repository as unknown as {
        commitActivation: (...args: unknown[]) => boolean;
      }
    ).commitActivation = (...args: unknown[]) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('store unavailable');
      }
      return commit!(...args);
    };
    const dto = { idempotencyKey: key() };
    await expect(
      service.activateAmendment(owner, TENANT, proposed.id, dto),
    ).rejects.toMatchObject({ errorCode: 'SYS_SERVICE_UNAVAILABLE' });
    expect(service.getAmendment(owner, TENANT, proposed.id).status).toBe(
      AmendmentStatus.APPROVED,
    );
    expect(service.listVersions(owner, TENANT, CHARTER)).toHaveLength(0);

    const retried = await service.activateAmendment(
      owner,
      TENANT,
      proposed.id,
      dto,
    );
    expect(retried.status).toBe(AmendmentStatus.EFFECTIVE);
    expect(service.listVersions(owner, TENANT, CHARTER)).toHaveLength(1);
  });

  it('registration denial does not reveal whether the charter exists', async () => {
    const capture = async (charterId: string) => {
      try {
        await service.registerActiveCharter(outsider, TENANT, charterId, {
          projectId: 'project-1',
          currentVersion: 3,
          members: {},
        });
        return null;
      } catch (error) {
        const e = error as { errorCode?: string; message?: string };
        return { errorCode: e.errorCode, message: e.message };
      }
    };
    const existing = await capture(CHARTER);
    const missing = await capture('charter-missing');
    expect(existing).not.toBeNull();
    expect(existing).toEqual(missing);
  });

  it('registration cannot rewrite the version in force', async () => {
    await expect(
      service.registerActiveCharter(admin, TENANT, CHARTER, {
        projectId: 'project-1',
        currentVersion: 9,
        members: {},
      }),
    ).rejects.toMatchObject({ errorCode: 'BIZ_CHARTER_AMENDMENT_STALE_BASE' });
    await expect(
      service.registerActiveCharter(owner, TENANT, 'charter-2', {
        projectId: 'project-2',
        currentVersion: 1,
        members: {},
      }),
    ).rejects.toMatchObject({ errorCode: 'AUTH_INSUFFICIENT_PERMISSIONS' });
  });
});
