import {
  BOUNDED_CONTEXT_ERRORS,
  BOUNDED_CONTEXTS,
  CAPSTONE_001_ITEM,
  assertTenantBoundary,
  assertValidFunding,
  assertValidMilestones,
  assertValidProject,
  transitionFunding,
  transitionMilestone,
  transitionProject,
  transitionPublication,
  transitionReview,
  type Funding,
  type Milestone,
  type Project,
  type Team,
} from './capstone-bounded-contexts';

const base = {
  tenantId: 'tenant-1',
  context: 'capstone' as const,
  createdBy: 'owner',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('CAPSTONE-001 bounded contexts', () => {
  it('defines two bounded contexts and the foundation work item', () => {
    expect(CAPSTONE_001_ITEM.key).toBe('CAPSTONE-001');
    expect(Object.keys(BOUNDED_CONTEXTS)).toEqual(['capstone', 'research']);
    expect(BOUNDED_CONTEXTS.capstone.owner).toContain('Project');
    expect(BOUNDED_CONTEXTS.research.owner).toContain('Publication');
  });

  it('enforces tenant boundaries', () => {
    const project = { ...base, id: 'project:p1' } as Project;
    expect(() => assertTenantBoundary('tenant-1', [project])).not.toThrow();
    expect(() => assertTenantBoundary('tenant-2', [project])).toThrow(
      BOUNDED_CONTEXT_ERRORS.TENANT_MISMATCH,
    );
  });

  it('validates project ownership against its team', () => {
    const project = {
      ...base,
      id: 'project:p1',
      callId: 'call:c1',
      title: 'Project',
      ownerId: 'owner',
      teamId: 'team:t1',
      status: 'draft',
    } as Project;
    const team = {
      ...base,
      id: 'team:t1',
      projectId: 'project:p1',
      leadId: 'lead',
      memberIds: ['owner'],
      status: 'forming',
    } as Team;
    expect(() => assertValidProject(project, team)).not.toThrow();
  });

  it('requires contiguous milestone sequences', () => {
    const milestones = [
      { ...base, id: 'milestone:m1', projectId: 'project:p1', sequence: 1 },
      { ...base, id: 'milestone:m2', projectId: 'project:p1', sequence: 2 },
    ] as Milestone[];
    expect(() => assertValidMilestones(milestones)).not.toThrow();
    milestones[1].sequence = 4;
    expect(() => assertValidMilestones(milestones)).toThrow(
      BOUNDED_CONTEXT_ERRORS.INVALID_SEQUENCE,
    );
  });

  it('allows only declared lifecycle transitions', () => {
    expect(transitionProject('draft', 'submitted')).toBe('submitted');
    expect(() => transitionProject('completed', 'active')).toThrow(
      BOUNDED_CONTEXT_ERRORS.INVALID_TRANSITION,
    );
    expect(transitionMilestone('submitted', 'accepted')).toBe('accepted');
    expect(transitionReview('assigned', 'in_progress')).toBe('in_progress');
    expect(transitionFunding('planned', 'reserved')).toBe('reserved');
    expect(transitionPublication('approved', 'published')).toBe('published');
  });

  it('rejects invalid funding amounts and currencies', () => {
    expect(() =>
      assertValidFunding({
        ...base,
        id: 'funding:f1',
        projectId: 'project:p1',
        milestoneId: 'milestone:m1',
        amountMinor: 0,
        currency: 'USD',
        status: 'planned',
      } as Funding),
    ).toThrow(BOUNDED_CONTEXT_ERRORS.INVALID_FUNDING);
  });
});
