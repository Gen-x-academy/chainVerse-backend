/**
 * CAREER-001: canonical bounded contexts for the Career Launchpad and
 * Talent Marketplace.
 *
 * This module is the shared domain contract only. It defines contexts,
 * canonical entities, typed identifiers, ownership boundaries, lifecycle
 * states and invariants. It deliberately does not define the role and
 * permission matrix (CAREER-002) and it never carries private payloads:
 * resumes, application answers, identity evidence, accommodations,
 * interview notes and private financial documents stay in their owning
 * services and are referenced by opaque id only.
 */

export type CareerContextName =
  | 'candidate'
  | 'employer'
  | 'hiring'
  | 'credential';

export type CareerEntityName =
  | 'Candidate'
  | 'Employer'
  | 'Opportunity'
  | 'Application'
  | 'Offer'
  | 'Credential'
  | 'Placement';

/** Tenant scope. Maps to `organizationId` on existing career collections. */
export type TenantId = string;
export type UserId = string;
export type CandidateId = `candidate:${string}`;
export type EmployerId = `employer:${string}`;
export type OpportunityId = `opportunity:${string}`;
export type ApplicationId = `application:${string}`;
export type OfferId = `offer:${string}`;
export type CredentialId = `credential:${string}`;
export type PlacementId = `placement:${string}`;

export interface CareerTransitionRecord<Status extends string = string> {
  actorId: UserId;
  reason: string;
  at: string;
  from: Status;
  to: Status;
  /** Entity version after this transition was applied. */
  version: number;
  idempotencyKey?: string;
}

export interface CareerEntity<Status extends string = string> {
  id: string;
  tenantId: TenantId;
  context: CareerContextName;
  status: Status;
  /** Optimistic-concurrency version; starts at 1, +1 per transition. */
  version: number;
  createdBy: UserId;
  createdAt: string;
  updatedAt: string;
  lastTransition?: CareerTransitionRecord<Status>;
}

export type CandidateStatus = 'draft' | 'active' | 'suspended' | 'archived';
export interface Candidate extends CareerEntity<CandidateStatus> {
  id: CandidateId;
  context: 'candidate';
  userId: UserId;
}

export type EmployerStatus =
  | 'draft'
  | 'active'
  | 'suspended'
  | 'blocked'
  | 'archived';
export interface Employer extends CareerEntity<EmployerStatus> {
  id: EmployerId;
  context: 'employer';
  organizationId: string;
}

export type OpportunityStatus =
  | 'draft'
  | 'published'
  | 'paused'
  | 'closed'
  | 'filled'
  | 'archived';
export interface Opportunity extends CareerEntity<OpportunityStatus> {
  id: OpportunityId;
  context: 'employer';
  employerId: EmployerId;
  title: string;
}

export type ApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'screening'
  | 'interview'
  | 'offer_extended'
  | 'hired'
  | 'rejected'
  | 'withdrawn'
  | 'expired';
export interface Application extends CareerEntity<ApplicationStatus> {
  id: ApplicationId;
  context: 'hiring';
  candidateId: CandidateId;
  opportunityId: OpportunityId;
  employerId: EmployerId;
  /** Opaque reference only; answers themselves never live on this aggregate. */
  answersRef?: string;
}

export type OfferStatus =
  | 'draft'
  | 'extended'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'rescinded';
export interface Offer extends CareerEntity<OfferStatus> {
  id: OfferId;
  context: 'hiring';
  applicationId: ApplicationId;
  candidateId: CandidateId;
  employerId: EmployerId;
  opportunityId: OpportunityId;
  /** Opaque reference only; offer terms are private and stay off events/logs. */
  termsRef?: string;
  expiresAt?: string;
}

export type CredentialStatus =
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'expired'
  | 'suspended'
  | 'revoked';
export interface Credential extends CareerEntity<CredentialStatus> {
  id: CredentialId;
  context: 'credential';
  candidateId: CandidateId;
  issuerId: string;
  /** Reference/id only; never raw identity evidence. */
  evidenceRef: string;
  issuedAt?: string;
  expiresAt?: string;
}

export type PlacementStatus =
  | 'proposed'
  | 'confirmed'
  | 'active'
  | 'completed'
  | 'ended_early'
  | 'cancelled';
export interface Placement extends CareerEntity<PlacementStatus> {
  id: PlacementId;
  context: 'hiring';
  applicationId: ApplicationId;
  offerId: OfferId;
  candidateId: CandidateId;
  employerId: EmployerId;
  opportunityId: OpportunityId;
  startsAt?: string;
  endsAt?: string;
}

export type AnyCareerEntity =
  | Candidate
  | Employer
  | Opportunity
  | Application
  | Offer
  | Credential
  | Placement;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

export const CAREER_001_ITEM = deepFreeze({
  id: 1,
  key: 'CAREER-001',
  name: 'Define career launchpad bounded contexts',
});

export const CAREER_ITEMS = deepFreeze([CAREER_001_ITEM]);

/**
 * Ownership registry. Every canonical entity is owned by exactly one
 * context; other contexts reference it by typed id and never embed or
 * mutate the foreign aggregate. `publishes`/`consumes` name the only
 * integration events allowed across the boundary, and those events carry
 * ids, tenant, status and version only (see assertPublicEventSafe).
 */
export const CAREER_BOUNDED_CONTEXTS: Record<
  CareerContextName,
  {
    name: string;
    owner: CareerEntityName[];
    references: CareerEntityName[];
    publishes: string[];
    consumes: string[];
  }
> = deepFreeze({
  candidate: {
    name: 'Candidate',
    owner: ['Candidate'],
    references: ['Credential'],
    publishes: ['career.candidate.status_changed'],
    consumes: ['career.credential.status_changed'],
  },
  employer: {
    name: 'Employer',
    owner: ['Employer', 'Opportunity'],
    references: [],
    publishes: [
      'career.employer.status_changed',
      'career.opportunity.status_changed',
    ],
    consumes: [],
  },
  hiring: {
    name: 'Hiring',
    owner: ['Application', 'Offer', 'Placement'],
    references: ['Candidate', 'Employer', 'Opportunity'],
    publishes: [
      'career.application.status_changed',
      'career.offer.status_changed',
      'career.placement.status_changed',
    ],
    consumes: [
      'career.candidate.status_changed',
      'career.employer.status_changed',
      'career.opportunity.status_changed',
    ],
  },
  credential: {
    name: 'Credential',
    owner: ['Credential'],
    references: ['Candidate'],
    publishes: ['career.credential.status_changed'],
    consumes: ['career.candidate.status_changed'],
  },
});

export const CANDIDATE_TRANSITIONS: Record<CandidateStatus, CandidateStatus[]> =
  deepFreeze({
    draft: ['active', 'archived'],
    active: ['suspended', 'archived'],
    suspended: ['active', 'archived'],
    archived: [],
  });

export const EMPLOYER_TRANSITIONS: Record<EmployerStatus, EmployerStatus[]> =
  deepFreeze({
    draft: ['active', 'archived'],
    active: ['suspended', 'blocked', 'archived'],
    suspended: ['active', 'blocked', 'archived'],
    blocked: ['archived'],
    archived: [],
  });

export const OPPORTUNITY_TRANSITIONS: Record<
  OpportunityStatus,
  OpportunityStatus[]
> = deepFreeze({
  draft: ['published', 'archived'],
  published: ['paused', 'closed', 'filled'],
  paused: ['published', 'closed', 'archived'],
  closed: ['archived'],
  filled: ['archived'],
  archived: [],
});

export const APPLICATION_TRANSITIONS: Record<
  ApplicationStatus,
  ApplicationStatus[]
> = deepFreeze({
  draft: ['submitted', 'withdrawn'],
  submitted: ['screening', 'rejected', 'withdrawn', 'expired'],
  screening: ['interview', 'rejected', 'withdrawn', 'expired'],
  interview: ['offer_extended', 'rejected', 'withdrawn', 'expired'],
  offer_extended: ['hired', 'rejected', 'withdrawn', 'expired'],
  hired: [],
  rejected: [],
  withdrawn: [],
  expired: [],
});

export const OFFER_TRANSITIONS: Record<OfferStatus, OfferStatus[]> = deepFreeze(
  {
    draft: ['extended', 'rescinded'],
    extended: ['accepted', 'declined', 'expired', 'rescinded'],
    accepted: [],
    declined: [],
    expired: [],
    rescinded: [],
  },
);

export const CREDENTIAL_TRANSITIONS: Record<
  CredentialStatus,
  CredentialStatus[]
> = deepFreeze({
  pending: ['verified', 'rejected'],
  verified: ['expired', 'suspended', 'revoked'],
  rejected: ['pending'],
  expired: ['pending', 'revoked'],
  suspended: ['verified', 'revoked'],
  revoked: [],
});

export const PLACEMENT_TRANSITIONS: Record<PlacementStatus, PlacementStatus[]> =
  deepFreeze({
    proposed: ['confirmed', 'cancelled'],
    confirmed: ['active', 'cancelled'],
    active: ['completed', 'ended_early'],
    completed: [],
    ended_early: [],
    cancelled: [],
  });

/** Application states that block a second application for the same pair. */
export const ACTIVE_APPLICATION_STATUSES: ApplicationStatus[] = deepFreeze([
  'draft',
  'submitted',
  'screening',
  'interview',
  'offer_extended',
  'hired',
]);

export const CAREER_BOUNDARY_ERRORS = deepFreeze({
  INVALID_TRANSITION: 'CAREER_BOUNDARY_INVALID_TRANSITION',
  STALE_VERSION: 'CAREER_BOUNDARY_STALE_VERSION',
  ACTOR_REQUIRED: 'CAREER_BOUNDARY_ACTOR_REQUIRED',
  REASON_REQUIRED: 'CAREER_BOUNDARY_REASON_REQUIRED',
  IDEMPOTENCY_CONFLICT: 'CAREER_BOUNDARY_IDEMPOTENCY_CONFLICT',
  TENANT_MISMATCH: 'CAREER_BOUNDARY_TENANT_MISMATCH',
  ACCESS_DENIED: 'CAREER_BOUNDARY_ACCESS_DENIED',
  CONTEXT_OWNERSHIP: 'CAREER_BOUNDARY_CONTEXT_OWNERSHIP',
  MISSING_REFERENCE: 'CAREER_BOUNDARY_MISSING_REFERENCE',
  INVALID_APPLICATION: 'CAREER_BOUNDARY_INVALID_APPLICATION',
  DUPLICATE_APPLICATION: 'CAREER_BOUNDARY_DUPLICATE_APPLICATION',
  INVALID_OFFER: 'CAREER_BOUNDARY_INVALID_OFFER',
  INVALID_PLACEMENT: 'CAREER_BOUNDARY_INVALID_PLACEMENT',
  INVALID_CREDENTIAL: 'CAREER_BOUNDARY_INVALID_CREDENTIAL',
  PROTECTED_ATTRIBUTE: 'CAREER_BOUNDARY_PROTECTED_ATTRIBUTE',
  PRIVATE_PAYLOAD: 'CAREER_BOUNDARY_PRIVATE_PAYLOAD',
  INVALID_TIMESTAMP: 'CAREER_BOUNDARY_INVALID_TIMESTAMP',
} as const);

function fail(code: string): never {
  throw new Error(code);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value));
}

/** Opaque reference only: no whitespace, never an inline data: payload. */
function isOpaqueRef(value: unknown): value is string {
  return (
    isNonEmptyString(value) &&
    !/\s/.test(value.trim()) &&
    !value.trim().toLowerCase().startsWith('data:')
  );
}

function hasTypedId(value: unknown, prefix: string): boolean {
  return (
    typeof value === 'string' &&
    value.startsWith(`${prefix}:`) &&
    isNonEmptyString(value.slice(prefix.length + 1)) &&
    !/\s/.test(value)
  );
}

function hasKnownStatus(
  status: unknown,
  transitions: Record<string, string[]>,
): boolean {
  return (
    typeof status === 'string' &&
    Boolean(Object.prototype.hasOwnProperty.call(transitions, status))
  );
}

export function assertCanTransition<T extends string>(
  from: T,
  to: T,
  transitions: Record<T, T[]>,
): T {
  const targets =
    transitions && Object.prototype.hasOwnProperty.call(transitions, from)
      ? transitions[from]
      : undefined;
  if (!Array.isArray(targets) || !targets.includes(to)) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION);
  }
  return to;
}

export function transitionCandidate(
  from: CandidateStatus,
  to: CandidateStatus,
): CandidateStatus {
  return assertCanTransition(from, to, CANDIDATE_TRANSITIONS);
}

export function transitionEmployer(
  from: EmployerStatus,
  to: EmployerStatus,
): EmployerStatus {
  return assertCanTransition(from, to, EMPLOYER_TRANSITIONS);
}

export function transitionOpportunity(
  from: OpportunityStatus,
  to: OpportunityStatus,
): OpportunityStatus {
  return assertCanTransition(from, to, OPPORTUNITY_TRANSITIONS);
}

export function transitionApplication(
  from: ApplicationStatus,
  to: ApplicationStatus,
): ApplicationStatus {
  return assertCanTransition(from, to, APPLICATION_TRANSITIONS);
}

export function transitionOffer(
  from: OfferStatus,
  to: OfferStatus,
): OfferStatus {
  return assertCanTransition(from, to, OFFER_TRANSITIONS);
}

export function transitionCredential(
  from: CredentialStatus,
  to: CredentialStatus,
): CredentialStatus {
  return assertCanTransition(from, to, CREDENTIAL_TRANSITIONS);
}

export function transitionPlacement(
  from: PlacementStatus,
  to: PlacementStatus,
): PlacementStatus {
  return assertCanTransition(from, to, PLACEMENT_TRANSITIONS);
}

export interface CareerTransitionCommand<Status extends string> {
  to: Status;
  actorId: UserId;
  reason: string;
  at: string;
  expectedVersion: number;
  idempotencyKey?: string;
}

/**
 * Apply a lifecycle transition without mutating the input entity.
 *
 * - Stale writers are rejected: `expectedVersion` must match the current
 *   version, so concurrent requests cannot both advance the same entity.
 * - Actor and reason are mandatory and recorded with time and the new
 *   version on `lastTransition`.
 * - A retry carrying the same idempotency key and target state returns the
 *   entity unchanged (no version bump, no duplicate side effect); reusing
 *   the key for a different target is a conflict.
 */
export function applyCareerTransition<
  Status extends string,
  E extends CareerEntity<Status>,
>(
  entity: E,
  transitions: Record<Status, Status[]>,
  command: CareerTransitionCommand<Status>,
): E {
  if (!entity || typeof entity !== 'object') {
    fail(CAREER_BOUNDARY_ERRORS.MISSING_REFERENCE);
  }
  if (!command || typeof command !== 'object') {
    fail(CAREER_BOUNDARY_ERRORS.ACTOR_REQUIRED);
  }
  if (!isNonEmptyString(command.actorId)) {
    fail(CAREER_BOUNDARY_ERRORS.ACTOR_REQUIRED);
  }
  if (!isNonEmptyString(command.reason)) {
    fail(CAREER_BOUNDARY_ERRORS.REASON_REQUIRED);
  }
  if (!isValidTimestamp(command.at)) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_TIMESTAMP);
  }
  if (
    command.idempotencyKey !== undefined &&
    typeof command.idempotencyKey !== 'string'
  ) {
    fail(CAREER_BOUNDARY_ERRORS.IDEMPOTENCY_CONFLICT);
  }
  const idempotencyKey = command.idempotencyKey?.trim() || undefined;
  const prior = entity.lastTransition;
  if (idempotencyKey && prior?.idempotencyKey === idempotencyKey) {
    // A replay is only a no-op on the exact post-transition snapshot;
    // the same key on any other state is a conflict, never a silent pass.
    if (
      prior.to === command.to &&
      prior.actorId === command.actorId &&
      entity.status === prior.to &&
      entity.version === prior.version
    ) {
      return entity;
    }
    fail(CAREER_BOUNDARY_ERRORS.IDEMPOTENCY_CONFLICT);
  }
  if (
    !Number.isInteger(entity.version) ||
    entity.version < 1 ||
    !Number.isInteger(command.expectedVersion) ||
    command.expectedVersion !== entity.version
  ) {
    fail(CAREER_BOUNDARY_ERRORS.STALE_VERSION);
  }
  assertCanTransition(entity.status, command.to, transitions);
  const version = entity.version + 1;
  return {
    ...entity,
    status: command.to,
    version,
    updatedAt: command.at,
    lastTransition: {
      actorId: command.actorId,
      reason: command.reason.trim(),
      at: command.at,
      from: entity.status,
      to: command.to,
      version,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    },
  };
}

export function assertTenantBoundary(
  tenantId: TenantId,
  entities: CareerEntity[],
): void {
  if (
    !isNonEmptyString(tenantId) ||
    !Array.isArray(entities) ||
    entities.some((entity) => !entity || entity.tenantId !== tenantId)
  ) {
    fail(CAREER_BOUNDARY_ERRORS.TENANT_MISMATCH);
  }
}

/**
 * Deny-by-default tenant access. Role/permission decisions belong to
 * CAREER-002; this boundary only guarantees an actor from another tenant
 * (or with no tenant) can never reach the entity.
 */
export function assertTenantAccess(
  actor: { userId: UserId; tenantId?: TenantId } | null | undefined,
  entity: CareerEntity,
): void {
  if (!entity) {
    fail(CAREER_BOUNDARY_ERRORS.MISSING_REFERENCE);
  }
  if (
    !isNonEmptyString(actor?.userId) ||
    !isNonEmptyString(actor?.tenantId) ||
    actor.tenantId !== entity.tenantId
  ) {
    fail(CAREER_BOUNDARY_ERRORS.ACCESS_DENIED);
  }
}

export function ownerContextOf(
  entityName: CareerEntityName,
): CareerContextName {
  const entry = (
    Object.entries(CAREER_BOUNDED_CONTEXTS) as [
      CareerContextName,
      (typeof CAREER_BOUNDED_CONTEXTS)[CareerContextName],
    ][]
  ).find(([, context]) => context.owner.includes(entityName));
  if (!entry) {
    fail(CAREER_BOUNDARY_ERRORS.CONTEXT_OWNERSHIP);
  }
  return entry[0];
}

export function assertContextOwnership(
  entityName: CareerEntityName,
  entity: CareerEntity,
): void {
  if (!entity) {
    fail(CAREER_BOUNDARY_ERRORS.MISSING_REFERENCE);
  }
  if (entity.context !== ownerContextOf(entityName)) {
    fail(CAREER_BOUNDARY_ERRORS.CONTEXT_OWNERSHIP);
  }
}

function requireReference<T>(value: T | null | undefined): T {
  if (!value) {
    fail(CAREER_BOUNDARY_ERRORS.MISSING_REFERENCE);
  }
  return value;
}

export function assertValidApplication(
  application: Application,
  candidate: Candidate,
  opportunity: Opportunity,
): void {
  requireReference(application);
  requireReference(candidate);
  requireReference(opportunity);
  assertContextOwnership('Application', application);
  assertContextOwnership('Candidate', candidate);
  assertContextOwnership('Opportunity', opportunity);
  if (
    !hasTypedId(application.id, 'application') ||
    !hasTypedId(candidate.id, 'candidate') ||
    !hasTypedId(opportunity.id, 'opportunity') ||
    !hasTypedId(application.candidateId, 'candidate') ||
    !hasTypedId(application.opportunityId, 'opportunity') ||
    !hasTypedId(application.employerId, 'employer') ||
    !hasTypedId(opportunity.employerId, 'employer') ||
    !isNonEmptyString(application.tenantId) ||
    !hasKnownStatus(application.status, APPLICATION_TRANSITIONS) ||
    !hasKnownStatus(candidate.status, CANDIDATE_TRANSITIONS) ||
    !hasKnownStatus(opportunity.status, OPPORTUNITY_TRANSITIONS) ||
    (application.answersRef !== undefined &&
      !isOpaqueRef(application.answersRef)) ||
    application.candidateId !== candidate.id ||
    application.opportunityId !== opportunity.id ||
    application.employerId !== opportunity.employerId ||
    application.tenantId !== candidate.tenantId ||
    application.tenantId !== opportunity.tenantId
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
  }
  // A live application needs an active candidate; terminal applications are
  // historical records and stay valid after a candidate is suspended.
  if (
    ACTIVE_APPLICATION_STATUSES.includes(application.status) &&
    candidate.status !== 'active'
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
  }
  if (
    application.status === 'submitted' &&
    opportunity.status !== 'published'
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
  }
}

/**
 * Retries and concurrent submits must not create a second live application
 * for the same candidate/opportunity pair. Re-applying after a terminal
 * rejection, withdrawal or expiry is allowed.
 */
export function assertNoDuplicateApplication(
  existing: Application[],
  candidateId: CandidateId,
  opportunityId: OpportunityId,
): void {
  if (
    !Array.isArray(existing) ||
    !hasTypedId(candidateId, 'candidate') ||
    !hasTypedId(opportunityId, 'opportunity') ||
    existing.some((application) => !application)
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
  }
  const duplicate = existing.some(
    (application) =>
      application.candidateId === candidateId &&
      application.opportunityId === opportunityId &&
      ACTIVE_APPLICATION_STATUSES.includes(application.status),
  );
  if (duplicate) {
    fail(CAREER_BOUNDARY_ERRORS.DUPLICATE_APPLICATION);
  }
}

export function assertValidOffer(offer: Offer, application: Application): void {
  requireReference(offer);
  requireReference(application);
  assertContextOwnership('Offer', offer);
  assertContextOwnership('Application', application);
  if (
    !hasTypedId(offer.id, 'offer') ||
    !hasTypedId(application.id, 'application') ||
    !isNonEmptyString(offer.tenantId) ||
    !hasKnownStatus(offer.status, OFFER_TRANSITIONS) ||
    !hasKnownStatus(application.status, APPLICATION_TRANSITIONS) ||
    (offer.termsRef !== undefined && !isOpaqueRef(offer.termsRef)) ||
    (offer.expiresAt !== undefined && !isValidTimestamp(offer.expiresAt)) ||
    offer.applicationId !== application.id ||
    offer.candidateId !== application.candidateId ||
    offer.employerId !== application.employerId ||
    offer.opportunityId !== application.opportunityId ||
    offer.tenantId !== application.tenantId
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_OFFER);
  }
  if (
    (offer.status === 'extended' || offer.status === 'accepted') &&
    application.status !== 'offer_extended' &&
    application.status !== 'hired'
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_OFFER);
  }
}

export function assertValidPlacement(
  placement: Placement,
  offer: Offer,
  application: Application,
): void {
  requireReference(placement);
  requireReference(offer);
  requireReference(application);
  assertContextOwnership('Placement', placement);
  assertContextOwnership('Offer', offer);
  assertContextOwnership('Application', application);
  if (
    !hasTypedId(placement.id, 'placement') ||
    !hasTypedId(offer.id, 'offer') ||
    !hasTypedId(application.id, 'application') ||
    !isNonEmptyString(placement.tenantId) ||
    !hasKnownStatus(placement.status, PLACEMENT_TRANSITIONS) ||
    !hasKnownStatus(offer.status, OFFER_TRANSITIONS) ||
    !hasKnownStatus(application.status, APPLICATION_TRANSITIONS) ||
    (placement.startsAt !== undefined &&
      !isValidTimestamp(placement.startsAt)) ||
    (placement.endsAt !== undefined && !isValidTimestamp(placement.endsAt)) ||
    placement.offerId !== offer.id ||
    placement.applicationId !== application.id ||
    // The offer itself must belong to this application/candidate/employer/
    // opportunity; matching ids on the placement alone do not prove it.
    offer.applicationId !== application.id ||
    offer.candidateId !== application.candidateId ||
    offer.employerId !== application.employerId ||
    offer.opportunityId !== application.opportunityId ||
    placement.candidateId !== application.candidateId ||
    placement.employerId !== application.employerId ||
    placement.opportunityId !== application.opportunityId ||
    placement.tenantId !== application.tenantId ||
    placement.tenantId !== offer.tenantId
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT);
  }
  if (placement.status !== 'cancelled' && offer.status !== 'accepted') {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT);
  }
  if (
    placement.startsAt &&
    placement.endsAt &&
    Date.parse(placement.endsAt) < Date.parse(placement.startsAt)
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT);
  }
}

export function assertValidCredential(
  credential: Credential,
  candidate: Candidate,
): void {
  requireReference(credential);
  requireReference(candidate);
  assertContextOwnership('Credential', credential);
  assertContextOwnership('Candidate', candidate);
  if (
    !hasTypedId(credential.id, 'credential') ||
    !hasTypedId(candidate.id, 'candidate') ||
    !isNonEmptyString(credential.tenantId) ||
    !isNonEmptyString(credential.issuerId) ||
    !hasKnownStatus(credential.status, CREDENTIAL_TRANSITIONS) ||
    !hasKnownStatus(candidate.status, CANDIDATE_TRANSITIONS) ||
    credential.candidateId !== candidate.id ||
    credential.tenantId !== candidate.tenantId
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
  }
  // Evidence is an opaque reference only, never an inline document payload.
  if (!isOpaqueRef(credential.evidenceRef)) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
  }
  if (
    (credential.issuedAt !== undefined &&
      !isValidTimestamp(credential.issuedAt)) ||
    (credential.expiresAt !== undefined &&
      !isValidTimestamp(credential.expiresAt)) ||
    (credential.issuedAt &&
      credential.expiresAt &&
      Date.parse(credential.expiresAt) <= Date.parse(credential.issuedAt))
  ) {
    fail(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
  }
}

function normalizeKey(key: string): string {
  return key
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** CamelCase / snake_case / kebab-case tokens, diacritics stripped. */
function keyTokens(key: string): string[] {
  return key
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isDeniedKey(key: string, denied: Set<string>): boolean {
  if (denied.has(normalizeKey(key))) {
    return true;
  }
  // Compound spellings (candidateRace, resumeUrl, answersRef, termsRef)
  // carry the denied attribute as a token.
  return keyTokens(key).some((token) => denied.has(token));
}

function scanKeys(value: unknown, denied: Set<string>, code: string): void {
  // Iterative walk: deeply nested input must fail with the stable code or
  // pass, never overflow the stack. Map/Set entries and symbol keys are
  // scanned too; cyclic graphs terminate via `seen`.
  const seen = new Set<object>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object' || seen.has(current)) {
      continue;
    }
    seen.add(current);
    if (current instanceof Map) {
      for (const [key, nested] of current.entries()) {
        if (typeof key === 'string' && isDeniedKey(key, denied)) {
          fail(code);
        }
        stack.push(key, nested);
      }
      continue;
    }
    if (current instanceof Set) {
      for (const nested of current.values()) {
        stack.push(nested);
      }
      continue;
    }
    if (Array.isArray(current)) {
      stack.push(...(current as unknown[]));
      continue;
    }
    for (const key of Object.keys(current)) {
      if (isDeniedKey(key, denied)) {
        fail(code);
      }
      stack.push((current as Record<string, unknown>)[key]);
    }
    for (const symbol of Object.getOwnPropertySymbols(current)) {
      if (symbol.description && isDeniedKey(symbol.description, denied)) {
        fail(code);
      }
      stack.push((current as Record<symbol, unknown>)[symbol]);
    }
  }
}

/**
 * Protected attributes must never enter ranking or screening inputs, at any
 * nesting level and under any casing/separator spelling.
 */
export const PROTECTED_ATTRIBUTE_KEYS = deepFreeze([
  'race',
  'ethnicity',
  'gender',
  'sex',
  'religion',
  'religiousBelief',
  'disability',
  'healthStatus',
  'medicalCondition',
  'age',
  'dateOfBirth',
  'maritalStatus',
  'familyStatus',
  'pregnancy',
  'sexualOrientation',
  'politicalOpinion',
  'nationalOrigin',
  'citizenshipStatus',
  'geneticInformation',
  'dob',
  'birthDate',
  'genderIdentity',
  'ethnicGroup',
  'religiousAffiliation',
  'disabilities',
  'disabilityStatus',
  'health',
  'veteranStatus',
] as const);

export function assertNoProtectedAttributes(input: unknown): void {
  scanKeys(
    input,
    new Set(PROTECTED_ATTRIBUTE_KEYS.map(normalizeKey)),
    CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE,
  );
}

/**
 * Integration events and log lines carry ids, tenant, status and version
 * only. Private career payloads must never cross a context boundary.
 */
export const PRIVATE_PAYLOAD_KEYS = deepFreeze([
  'resume',
  'resumeText',
  'cv',
  'applicationAnswers',
  'answers',
  'identityEvidence',
  'identityDocument',
  'accommodation',
  'accommodations',
  'interviewNotes',
  'financialDocument',
  'financialDocuments',
  'salaryExpectation',
  'offerTerms',
  'terms',
  'evidence',
  'documentPayload',
  'answer',
  'interviewNote',
  'salary',
  'compensation',
  'passportNumber',
  'nationalId',
  'bankStatement',
  'answersRef',
  'termsRef',
  'evidenceRef',
] as const);

export function assertPublicEventSafe(payload: unknown): void {
  scanKeys(
    payload,
    new Set(PRIVATE_PAYLOAD_KEYS.map(normalizeKey)),
    CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD,
  );
}
