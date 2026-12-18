export type BoundedContextName = 'capstone' | 'research';
export type EntityName =
  | 'Call'
  | 'Project'
  | 'Team'
  | 'Milestone'
  | 'Review'
  | 'Funding'
  | 'Output'
  | 'Publication';

export type TenantId = string;
export type UserId = string;
export type CallId = `call:${string}`;
export type ProjectId = `project:${string}`;
export type TeamId = `team:${string}`;
export type MilestoneId = `milestone:${string}`;
export type ReviewId = `review:${string}`;
export type FundingId = `funding:${string}`;
export type OutputId = `output:${string}`;
export type PublicationId = `publication:${string}`;

export interface BoundedContextEntity {
  id: string;
  tenantId: TenantId;
  context: BoundedContextName;
  createdBy: UserId;
  createdAt: string;
  updatedAt: string;
}

export type CallStatus = 'draft' | 'open' | 'closed' | 'cancelled';
export interface Call extends BoundedContextEntity {
  id: CallId;
  name: string;
  ownerId: UserId;
  status: CallStatus;
  opensAt: string;
  closesAt: string;
}

export type ProjectStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'active'
  | 'paused'
  | 'completed'
  | 'archived'
  | 'rejected';
export interface Project extends BoundedContextEntity {
  id: ProjectId;
  callId: CallId;
  title: string;
  ownerId: UserId;
  teamId: TeamId;
  status: ProjectStatus;
}

export type TeamStatus = 'forming' | 'active' | 'disbanded';
export interface Team extends BoundedContextEntity {
  id: TeamId;
  projectId: ProjectId;
  leadId: UserId;
  memberIds: UserId[];
  status: TeamStatus;
}

export type MilestoneStatus =
  | 'planned'
  | 'in_progress'
  | 'submitted'
  | 'accepted'
  | 'rejected';
export interface Milestone extends BoundedContextEntity {
  id: MilestoneId;
  projectId: ProjectId;
  sequence: number;
  status: MilestoneStatus;
  dueAt: string;
}

export type ReviewStatus =
  | 'assigned'
  | 'in_progress'
  | 'submitted'
  | 'accepted'
  | 'revision_requested'
  | 'cancelled';
export interface Review extends BoundedContextEntity {
  id: ReviewId;
  projectId: ProjectId;
  milestoneId: MilestoneId;
  reviewerId: UserId;
  status: ReviewStatus;
}

export type FundingStatus =
  | 'planned'
  | 'reserved'
  | 'released'
  | 'reconciled'
  | 'cancelled';
export interface Funding extends BoundedContextEntity {
  id: FundingId;
  projectId: ProjectId;
  milestoneId: MilestoneId;
  amountMinor: number;
  currency: string;
  status: FundingStatus;
}

export type OutputStatus =
  | 'draft'
  | 'submitted'
  | 'accepted'
  | 'published'
  | 'withdrawn';
export interface Output extends BoundedContextEntity {
  id: OutputId;
  projectId: ProjectId;
  milestoneId?: MilestoneId;
  ownerId: UserId;
  title: string;
  status: OutputStatus;
  contentHash: string;
}

export type PublicationStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'published'
  | 'retracted';
export interface Publication extends BoundedContextEntity {
  id: PublicationId;
  projectId: ProjectId;
  outputId: OutputId;
  status: PublicationStatus;
  doi?: string;
  publishedAt?: string;
}

export const BOUNDED_CONTEXTS: Record<
  BoundedContextName,
  { name: string; owner: EntityName[]; sharedKernel: EntityName[] }
> = {
  capstone: {
    name: 'Capstone',
    owner: ['Call', 'Project', 'Team', 'Milestone', 'Review', 'Funding', 'Output'],
    sharedKernel: ['Publication'],
  },
  research: {
    name: 'Research',
    owner: ['Call', 'Project', 'Team', 'Milestone', 'Review', 'Funding', 'Output', 'Publication'],
    sharedKernel: [],
  },
};

export const CAPSTONE_001_ITEM = {
  id: 1,
  key: 'CAPSTONE-001',
  name: 'Define capstone and research bounded contexts',
};

export const CAPSTONE_ITEMS = [CAPSTONE_001_ITEM];

export const CALL_TRANSITIONS: Record<CallStatus, CallStatus[]> = {
  draft: ['open', 'cancelled'],
  open: ['closed', 'cancelled'],
  closed: [],
  cancelled: [],
};

export const PROJECT_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  draft: ['submitted', 'rejected', 'archived'],
  submitted: ['approved', 'rejected'],
  approved: ['active', 'archived'],
  active: ['paused', 'completed', 'archived'],
  paused: ['active', 'completed', 'archived'],
  completed: ['archived'],
  archived: [],
  rejected: ['draft', 'archived'],
};

export const TEAM_TRANSITIONS: Record<TeamStatus, TeamStatus[]> = {
  forming: ['active', 'disbanded'],
  active: ['disbanded'],
  disbanded: [],
};

export const MILESTONE_TRANSITIONS: Record<MilestoneStatus, MilestoneStatus[]> = {
  planned: ['in_progress'],
  in_progress: ['submitted'],
  submitted: ['accepted', 'rejected'],
  accepted: [],
  rejected: ['in_progress'],
};

export const REVIEW_TRANSITIONS: Record<ReviewStatus, ReviewStatus[]> = {
  assigned: ['in_progress', 'cancelled'],
  in_progress: ['submitted', 'cancelled'],
  submitted: ['accepted', 'revision_requested', 'cancelled'],
  accepted: [],
  revision_requested: [],
  cancelled: [],
};

export const FUNDING_TRANSITIONS: Record<FundingStatus, FundingStatus[]> = {
  planned: ['reserved', 'cancelled'],
  reserved: ['released', 'cancelled'],
  released: ['reconciled', 'cancelled'],
  reconciled: [],
  cancelled: [],
};

export const OUTPUT_TRANSITIONS: Record<OutputStatus, OutputStatus[]> = {
  draft: ['submitted', 'withdrawn'],
  submitted: ['accepted', 'withdrawn'],
  accepted: ['published', 'withdrawn'],
  published: ['withdrawn'],
  withdrawn: [],
};

export const PUBLICATION_TRANSITIONS: Record<PublicationStatus, PublicationStatus[]> = {
  draft: ['submitted'],
  submitted: ['approved', 'draft'],
  approved: ['published'],
  published: ['retracted'],
  retracted: [],
};

export const BOUNDED_CONTEXT_ERRORS = {
  INVALID_TRANSITION: 'CAPSTONE_BOUNDARY_INVALID_TRANSITION',
  TENANT_MISMATCH: 'CAPSTONE_BOUNDARY_TENANT_MISMATCH',
  INVALID_TEAM: 'CAPSTONE_BOUNDARY_INVALID_TEAM',
  INVALID_SEQUENCE: 'CAPSTONE_BOUNDARY_INVALID_SEQUENCE',
  INVALID_FUNDING: 'CAPSTONE_BOUNDARY_INVALID_FUNDING',
  PUBLICATION_OWNER: 'CAPSTONE_BOUNDARY_PUBLICATION_OWNER',
} as const;

export function assertTenantBoundary<T extends BoundedContextEntity>(
  tenantId: TenantId,
  entities: T[],
): void {
  if (entities.some((entity) => entity.tenantId !== tenantId)) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.TENANT_MISMATCH);
  }
}

export function assertCanTransition<T extends string>(
  from: T,
  to: T,
  transitions: Record<T, T[]>,
): T {
  if (!transitions[from]?.includes(to)) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_TRANSITION);
  }
  return to;
}

export function transitionCall(from: CallStatus, to: CallStatus): CallStatus {
  return assertCanTransition(from, to, CALL_TRANSITIONS);
}

export function transitionProject(from: ProjectStatus, to: ProjectStatus): ProjectStatus {
  return assertCanTransition(from, to, PROJECT_TRANSITIONS);
}

export function transitionTeam(from: TeamStatus, to: TeamStatus): TeamStatus {
  return assertCanTransition(from, to, TEAM_TRANSITIONS);
}

export function transitionMilestone(from: MilestoneStatus, to: MilestoneStatus): MilestoneStatus {
  return assertCanTransition(from, to, MILESTONE_TRANSITIONS);
}

export function transitionReview(from: ReviewStatus, to: ReviewStatus): ReviewStatus {
  return assertCanTransition(from, to, REVIEW_TRANSITIONS);
}

export function transitionFunding(from: FundingStatus, to: FundingStatus): FundingStatus {
  return assertCanTransition(from, to, FUNDING_TRANSITIONS);
}

export function transitionOutput(from: OutputStatus, to: OutputStatus): OutputStatus {
  return assertCanTransition(from, to, OUTPUT_TRANSITIONS);
}

export function transitionPublication(
  from: PublicationStatus,
  to: PublicationStatus,
): PublicationStatus {
  return assertCanTransition(from, to, PUBLICATION_TRANSITIONS);
}

export function assertValidProject(project: Project, team: Team): void {
  if (project.tenantId !== team.tenantId || project.teamId !== team.id) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_TEAM);
  }
  if (project.callId === undefined || project.ownerId === undefined) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_TEAM);
  }
  if (!team.memberIds.includes(project.ownerId) && team.leadId !== project.ownerId) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_TEAM);
  }
}

export function assertValidMilestones(milestones: Milestone[]): void {
  const ordered = milestones.map((milestone) => milestone.sequence).sort((a, b) => a - b);
  if (
    ordered.length === 0 ||
    ordered.some((sequence, index) => !Number.isSafeInteger(sequence) || sequence !== index + 1)
  ) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_SEQUENCE);
  }
  const projectIds = new Set(milestones.map((milestone) => milestone.projectId));
  if (projectIds.size !== 1) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_SEQUENCE);
  }
}

export function assertValidFunding(funding: Funding): void {
  const currency = funding.currency.trim();
  if (
    !Number.isSafeInteger(funding.amountMinor) ||
    funding.amountMinor <= 0 ||
    currency.length < 3 ||
    currency.length > 3 ||
    !/^[A-Z]{3}$/.test(currency)
  ) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.INVALID_FUNDING);
  }
}

export function assertPublicationOwnedByResearch(
  publication: Publication,
  project: Project,
  output: Output,
): void {
  if (
    publication.context !== 'research' ||
    project.context !== 'research' ||
    output.context !== 'research' ||
    publication.projectId !== project.id ||
    publication.outputId !== output.id ||
    publication.tenantId !== project.tenantId ||
    project.tenantId !== output.tenantId ||
    !['accepted', 'published'].includes(output.status)
  ) {
    throw new Error(BOUNDED_CONTEXT_ERRORS.PUBLICATION_OWNER);
  }
}
