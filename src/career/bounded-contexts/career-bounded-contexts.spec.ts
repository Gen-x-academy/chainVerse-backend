import {
  ACTIVE_APPLICATION_STATUSES,
  APPLICATION_TRANSITIONS,
  CANDIDATE_TRANSITIONS,
  CAREER_001_ITEM,
  CAREER_BOUNDED_CONTEXTS,
  CAREER_BOUNDARY_ERRORS,
  CREDENTIAL_TRANSITIONS,
  EMPLOYER_TRANSITIONS,
  OFFER_TRANSITIONS,
  OPPORTUNITY_TRANSITIONS,
  PLACEMENT_TRANSITIONS,
  applyCareerTransition,
  assertContextOwnership,
  assertNoDuplicateApplication,
  assertNoProtectedAttributes,
  assertPublicEventSafe,
  assertTenantAccess,
  assertTenantBoundary,
  assertValidApplication,
  assertValidCredential,
  assertValidOffer,
  assertValidPlacement,
  ownerContextOf,
  transitionApplication,
  transitionCandidate,
  transitionCredential,
  transitionEmployer,
  transitionOffer,
  transitionOpportunity,
  transitionPlacement,
  type Application,
  type Candidate,
  type CandidateStatus,
  type CareerEntityName,
  type Credential,
  type Employer,
  type Offer,
  type Opportunity,
  type Placement,
} from './career-bounded-contexts';

const at = '2026-12-20T09:00:00.000Z';
const base = {
  tenantId: 'tenant-1',
  version: 1,
  createdBy: 'user-1',
  createdAt: at,
  updatedAt: at,
};

const candidate: Candidate = {
  ...base,
  id: 'candidate:c1',
  context: 'candidate',
  status: 'active',
  userId: 'user-1',
};
const employer: Employer = {
  ...base,
  id: 'employer:e1',
  context: 'employer',
  status: 'active',
  organizationId: 'tenant-1',
};
const opportunity: Opportunity = {
  ...base,
  id: 'opportunity:o1',
  context: 'employer',
  status: 'published',
  employerId: 'employer:e1',
  title: 'Backend intern',
};
const application: Application = {
  ...base,
  id: 'application:a1',
  context: 'hiring',
  status: 'submitted',
  candidateId: 'candidate:c1',
  opportunityId: 'opportunity:o1',
  employerId: 'employer:e1',
};
const offer: Offer = {
  ...base,
  id: 'offer:of1',
  context: 'hiring',
  status: 'extended',
  applicationId: 'application:a1',
  candidateId: 'candidate:c1',
  employerId: 'employer:e1',
  opportunityId: 'opportunity:o1',
};
const credential: Credential = {
  ...base,
  id: 'credential:cr1',
  context: 'credential',
  status: 'verified',
  candidateId: 'candidate:c1',
  issuerId: 'issuer-1',
  evidenceRef: 'evidence:abc123',
  issuedAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2027-01-01T00:00:00.000Z',
};
const placement: Placement = {
  ...base,
  id: 'placement:p1',
  context: 'hiring',
  status: 'confirmed',
  applicationId: 'application:a1',
  offerId: 'offer:of1',
  candidateId: 'candidate:c1',
  employerId: 'employer:e1',
  opportunityId: 'opportunity:o1',
  startsAt: '2027-01-05T00:00:00.000Z',
  endsAt: '2027-07-05T00:00:00.000Z',
};

describe('CAREER-001 career bounded contexts', () => {
  it('defines the foundation work item and four contexts', () => {
    expect(CAREER_001_ITEM.key).toBe('CAREER-001');
    expect(Object.keys(CAREER_BOUNDED_CONTEXTS)).toEqual([
      'candidate',
      'employer',
      'hiring',
      'credential',
    ]);
  });

  it('owns every canonical entity exactly once', () => {
    const owned = Object.values(CAREER_BOUNDED_CONTEXTS).flatMap(
      (context) => context.owner,
    );
    const expected: CareerEntityName[] = [
      'Candidate',
      'Employer',
      'Opportunity',
      'Application',
      'Offer',
      'Credential',
      'Placement',
    ];
    expect([...owned].sort()).toEqual([...expected].sort());
    expect(new Set(owned).size).toBe(owned.length);
    expect(ownerContextOf('Application')).toBe('hiring');
    expect(ownerContextOf('Credential')).toBe('credential');
    expect(ownerContextOf('Opportunity')).toBe('employer');
  });

  it('rejects entities declared in a non-owning context', () => {
    expect(() =>
      assertContextOwnership('Application', application),
    ).not.toThrow();
    expect(() =>
      assertContextOwnership('Application', {
        ...application,
        context: 'candidate',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.CONTEXT_OWNERSHIP);
  });

  it('allows only declared lifecycle transitions for every entity', () => {
    expect(transitionCandidate('draft', 'active')).toBe('active');
    expect(transitionEmployer('active', 'blocked')).toBe('blocked');
    expect(transitionOpportunity('published', 'filled')).toBe('filled');
    expect(transitionApplication('interview', 'offer_extended')).toBe(
      'offer_extended',
    );
    expect(transitionOffer('extended', 'accepted')).toBe('accepted');
    expect(transitionCredential('verified', 'revoked')).toBe('revoked');
    expect(transitionPlacement('active', 'completed')).toBe('completed');

    expect(() => transitionCandidate('archived', 'active')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
    expect(() => transitionEmployer('blocked', 'active')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
    expect(() => transitionOpportunity('filled', 'published')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
    expect(() => transitionApplication('hired', 'screening')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
    expect(() => transitionOffer('accepted', 'rescinded')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
    expect(() => transitionCredential('revoked', 'verified')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
    expect(() => transitionPlacement('completed', 'active')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
  });

  it('has no transition out of any terminal state', () => {
    const maps = [
      CANDIDATE_TRANSITIONS,
      EMPLOYER_TRANSITIONS,
      OPPORTUNITY_TRANSITIONS,
      APPLICATION_TRANSITIONS,
      OFFER_TRANSITIONS,
      CREDENTIAL_TRANSITIONS,
      PLACEMENT_TRANSITIONS,
    ];
    for (const map of maps) {
      for (const targets of Object.values(map)) {
        for (const target of targets) {
          expect(Object.keys(map)).toContain(target);
        }
      }
    }
    expect(APPLICATION_TRANSITIONS.hired).toEqual([]);
    expect(OFFER_TRANSITIONS.accepted).toEqual([]);
    expect(CREDENTIAL_TRANSITIONS.revoked).toEqual([]);
  });

  it('records actor, reason, time and version on transition without mutating input', () => {
    const next = applyCareerTransition(application, APPLICATION_TRANSITIONS, {
      to: 'screening',
      actorId: 'recruiter-1',
      reason: '  Meets published criteria  ',
      at,
      expectedVersion: 1,
      idempotencyKey: 'req-1',
    });
    expect(next.status).toBe('screening');
    expect(next.version).toBe(2);
    expect(next.lastTransition).toEqual({
      actorId: 'recruiter-1',
      reason: 'Meets published criteria',
      at,
      from: 'submitted',
      to: 'screening',
      version: 2,
      idempotencyKey: 'req-1',
    });
    expect(application.status).toBe('submitted');
    expect(application.version).toBe(1);
  });

  it('rejects stale versions, missing actor and missing reason', () => {
    const command = {
      to: 'screening' as const,
      actorId: 'recruiter-1',
      reason: 'review',
      at,
      expectedVersion: 1,
    };
    expect(() =>
      applyCareerTransition(application, APPLICATION_TRANSITIONS, {
        ...command,
        expectedVersion: 99,
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.STALE_VERSION);
    expect(() =>
      applyCareerTransition(application, APPLICATION_TRANSITIONS, {
        ...command,
        actorId: ' ',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.ACTOR_REQUIRED);
    expect(() =>
      applyCareerTransition(application, APPLICATION_TRANSITIONS, {
        ...command,
        reason: '',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.REASON_REQUIRED);
  });

  it('makes retries idempotent and key reuse for another target a conflict', () => {
    const command = {
      to: 'screening' as const,
      actorId: 'recruiter-1',
      reason: 'review',
      at,
      expectedVersion: 1,
      idempotencyKey: 'req-1',
    };
    const next = applyCareerTransition(
      application,
      APPLICATION_TRANSITIONS,
      command,
    );
    // Same key + target, even with the now-stale expectedVersion, is a no-op.
    expect(applyCareerTransition(next, APPLICATION_TRANSITIONS, command)).toBe(
      next,
    );
    expect(next.version).toBe(2);
    expect(() =>
      applyCareerTransition(next, APPLICATION_TRANSITIONS, {
        ...command,
        to: 'rejected',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.IDEMPOTENCY_CONFLICT);
  });

  it('enforces tenant isolation and deny-by-default access', () => {
    expect(() =>
      assertTenantBoundary('tenant-1', [candidate, application]),
    ).not.toThrow();
    expect(() => assertTenantBoundary('tenant-2', [candidate])).toThrow(
      CAREER_BOUNDARY_ERRORS.TENANT_MISMATCH,
    );
    expect(() =>
      assertTenantAccess(
        { userId: 'user-1', tenantId: 'tenant-1' },
        application,
      ),
    ).not.toThrow();
    expect(() =>
      assertTenantAccess(
        { userId: 'user-1', tenantId: 'tenant-2' },
        application,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.ACCESS_DENIED);
    expect(() => assertTenantAccess({ userId: 'user-1' }, application)).toThrow(
      CAREER_BOUNDARY_ERRORS.ACCESS_DENIED,
    );
    expect(() => assertTenantAccess(null, application)).toThrow(
      CAREER_BOUNDARY_ERRORS.ACCESS_DENIED,
    );
  });

  it('validates application references, candidate state and opportunity state', () => {
    expect(() =>
      assertValidApplication(application, candidate, opportunity),
    ).not.toThrow();
    expect(() =>
      assertValidApplication(
        { ...application, employerId: 'employer:other' },
        candidate,
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    expect(() =>
      assertValidApplication(
        application,
        { ...candidate, status: 'suspended' },
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    expect(() =>
      assertValidApplication(application, candidate, {
        ...opportunity,
        status: 'paused',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    // Terminal applications remain valid historical records.
    expect(() =>
      assertValidApplication(
        { ...application, status: 'rejected' },
        { ...candidate, status: 'archived' },
        { ...opportunity, status: 'closed' },
      ),
    ).not.toThrow();
  });

  it('blocks duplicate live applications but allows re-applying after terminal states', () => {
    expect(ACTIVE_APPLICATION_STATUSES).toContain('submitted');
    expect(() =>
      assertNoDuplicateApplication(
        [application],
        'candidate:c1',
        'opportunity:o1',
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.DUPLICATE_APPLICATION);
    for (const status of ['rejected', 'withdrawn', 'expired'] as const) {
      expect(() =>
        assertNoDuplicateApplication(
          [{ ...application, status }],
          'candidate:c1',
          'opportunity:o1',
        ),
      ).not.toThrow();
    }
    expect(() =>
      assertNoDuplicateApplication(
        [application],
        'candidate:c2',
        'opportunity:o1',
      ),
    ).not.toThrow();
  });

  it('validates offer and placement chains', () => {
    const interviewing = { ...application, status: 'offer_extended' as const };
    expect(() => assertValidOffer(offer, interviewing)).not.toThrow();
    expect(() => assertValidOffer(offer, application)).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_OFFER,
    );
    expect(() =>
      assertValidOffer(
        { ...offer, candidateId: 'candidate:other' },
        interviewing,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_OFFER);

    const accepted = { ...offer, status: 'accepted' as const };
    const hired = { ...application, status: 'hired' as const };
    expect(() =>
      assertValidPlacement(placement, accepted, hired),
    ).not.toThrow();
    expect(() => assertValidPlacement(placement, offer, hired)).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT,
    );
    expect(() =>
      assertValidPlacement(
        { ...placement, endsAt: '2026-01-01T00:00:00.000Z' },
        accepted,
        hired,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT);
  });

  it('validates credential ownership, evidence reference and expiry', () => {
    expect(() => assertValidCredential(credential, candidate)).not.toThrow();
    expect(() =>
      assertValidCredential(
        { ...credential, evidenceRef: 'data:application/pdf;base64,AAAA' },
        candidate,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
    expect(() =>
      assertValidCredential(
        { ...credential, evidenceRef: 'raw document text' },
        candidate,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
    expect(() =>
      assertValidCredential(
        { ...credential, expiresAt: credential.issuedAt },
        candidate,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
    expect(() =>
      assertValidCredential({ ...credential, tenantId: 'tenant-2' }, candidate),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
  });

  it('fails with a stable code when a referenced aggregate is missing', () => {
    expect(() =>
      assertValidApplication(
        application,
        undefined as unknown as Candidate,
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.MISSING_REFERENCE);
    expect(() =>
      assertValidOffer(offer, null as unknown as Application),
    ).toThrow(CAREER_BOUNDARY_ERRORS.MISSING_REFERENCE);
  });

  it('excludes protected attributes from ranking/screening inputs at any depth', () => {
    expect(() =>
      assertNoProtectedAttributes({
        skills: ['typescript'],
        yearsExperience: 3,
      }),
    ).not.toThrow();
    expect(() =>
      assertNoProtectedAttributes({ candidate: { gender: 'x' } }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE);
    expect(() =>
      assertNoProtectedAttributes([{ Date_Of_Birth: '2000-01-01' }]),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE);
    expect(() =>
      assertNoProtectedAttributes({ profile: { 'marital-status': 'single' } }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE);
  });

  it('keeps private payloads out of public events and logs', () => {
    expect(() =>
      assertPublicEventSafe({
        type: 'career.application.status_changed',
        tenantId: 'tenant-1',
        applicationId: 'application:a1',
        status: 'screening',
        version: 2,
      }),
    ).not.toThrow();
    expect(() =>
      assertPublicEventSafe({ applicationId: 'a1', resumeText: '...' }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD);
    expect(() =>
      assertPublicEventSafe({ nested: [{ interview_notes: 'private' }] }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD);
    expect(() =>
      assertPublicEventSafe({ offer: { salaryExpectation: 1 } }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD);
  });

  it('tolerates cyclic screening inputs without hanging', () => {
    const cyclic: Record<string, unknown> = { skills: ['node'] };
    cyclic.self = cyclic;
    expect(() => assertNoProtectedAttributes(cyclic)).not.toThrow();
  });
  it('rejects prototype-chain and unknown statuses with the stable code', () => {
    for (const from of ['__proto__', 'constructor', 'bogus']) {
      expect(() =>
        transitionCandidate(from as CandidateStatus, 'active'),
      ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION);
    }
  });

  it('freezes registries so transition maps cannot be mutated open', () => {
    expect(Object.isFrozen(CAREER_BOUNDED_CONTEXTS)).toBe(true);
    expect(Object.isFrozen(CANDIDATE_TRANSITIONS)).toBe(true);
    expect(Object.isFrozen(CANDIDATE_TRANSITIONS.archived)).toBe(true);
    expect(Object.isFrozen(ACTIVE_APPLICATION_STATUSES)).toBe(true);
    expect(() => transitionCandidate('archived', 'active')).toThrow(
      CAREER_BOUNDARY_ERRORS.INVALID_TRANSITION,
    );
  });

  it('rejects malformed transition commands with stable codes', () => {
    const command = {
      to: 'screening' as const,
      actorId: 'recruiter-1',
      reason: 'review',
      at,
      expectedVersion: 1,
    };
    expect(() =>
      applyCareerTransition(
        application,
        APPLICATION_TRANSITIONS,
        null as never,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.ACTOR_REQUIRED);
    expect(() =>
      applyCareerTransition(application, APPLICATION_TRANSITIONS, {
        ...command,
        actorId: 123 as never,
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.ACTOR_REQUIRED);
    expect(() =>
      applyCareerTransition(application, APPLICATION_TRANSITIONS, {
        ...command,
        at: 'not-a-date',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_TIMESTAMP);
    expect(() =>
      applyCareerTransition(
        { ...application, version: 1.5 },
        APPLICATION_TRANSITIONS,
        { ...command, expectedVersion: 1.5 },
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.STALE_VERSION);
    // Whitespace-only idempotency keys are not stored as keys.
    const next = applyCareerTransition(application, APPLICATION_TRANSITIONS, {
      ...command,
      idempotencyKey: '  ',
    });
    expect(next.lastTransition?.idempotencyKey).toBeUndefined();
  });

  it('treats idempotent replay on a non-matching snapshot as a conflict', () => {
    const command = {
      to: 'screening' as const,
      actorId: 'recruiter-1',
      reason: 'review',
      at,
      expectedVersion: 1,
      idempotencyKey: 'req-9',
    };
    const next = applyCareerTransition(
      application,
      APPLICATION_TRANSITIONS,
      command,
    );
    expect(applyCareerTransition(next, APPLICATION_TRANSITIONS, command)).toBe(
      next,
    );
    // Same key, but the entity never actually reached the recorded state.
    expect(() =>
      applyCareerTransition(
        { ...application, lastTransition: next.lastTransition },
        APPLICATION_TRANSITIONS,
        command,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.IDEMPOTENCY_CONFLICT);
  });

  it('validates referenced aggregates: context, typed ids, status, refs', () => {
    expect(() =>
      assertValidApplication(
        application,
        { ...candidate, context: 'hiring' },
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.CONTEXT_OWNERSHIP);
    expect(() =>
      assertValidApplication(application, candidate, {
        ...opportunity,
        context: 'candidate',
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.CONTEXT_OWNERSHIP);
    expect(() =>
      assertValidApplication(
        { ...application, candidateId: 'employer:c1' as never },
        { ...candidate, id: 'employer:c1' as never },
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    expect(() =>
      assertValidApplication(
        { ...application, status: 'bogus' as never },
        candidate,
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    expect(() =>
      assertValidApplication(
        { ...application, answersRef: 'data:text/plain;base64,AAAA' },
        candidate,
        opportunity,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    expect(() =>
      assertNoDuplicateApplication(
        [null as never],
        'candidate:c1',
        'opportunity:o1',
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_APPLICATION);
    expect(() => assertTenantBoundary('tenant-1', null as never)).toThrow(
      CAREER_BOUNDARY_ERRORS.TENANT_MISMATCH,
    );
  });

  it('validates offer/placement/credential chains and dates strictly', () => {
    const interviewing = { ...application, status: 'offer_extended' as const };
    expect(() =>
      assertValidOffer(
        { ...offer, termsRef: 'data:text/plain,secret' },
        interviewing,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_OFFER);
    expect(() =>
      assertValidOffer({ ...offer, expiresAt: 'garbage' }, interviewing),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_OFFER);

    const accepted = { ...offer, status: 'accepted' as const };
    const hired = { ...application, status: 'hired' as const };
    // Offer belonging to another application/candidate must not validate a
    // placement just because the placement ids match the application.
    expect(() =>
      assertValidPlacement(
        placement,
        {
          ...accepted,
          applicationId: 'application:other',
          candidateId: 'candidate:other',
        },
        hired,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT);
    expect(() =>
      assertValidPlacement(
        { ...placement, startsAt: 'garbage', endsAt: 'junk' },
        accepted,
        hired,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_PLACEMENT);

    expect(() =>
      assertValidCredential(credential, { ...candidate, context: 'hiring' }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.CONTEXT_OWNERSHIP);
    expect(() =>
      assertValidCredential(
        { ...credential, issuerId: ' ', issuedAt: 'garbage' },
        candidate,
      ),
    ).toThrow(CAREER_BOUNDARY_ERRORS.INVALID_CREDENTIAL);
  });

  it('scans Map/Set/symbol/compound keys and deep graphs without overflow', () => {
    expect(() =>
      assertNoProtectedAttributes({
        profile: new Map([['race', 'x']]),
      }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE);
    expect(() =>
      assertNoProtectedAttributes({ profile: new Set([{ gender: 'x' }]) }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE);
    expect(() => assertNoProtectedAttributes({ candidateRace: 'x' })).toThrow(
      CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE,
    );
    expect(() => assertNoProtectedAttributes({ dob: '2000-01-01' })).toThrow(
      CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE,
    );
    expect(() =>
      assertNoProtectedAttributes({ [Symbol('race')]: 'x' }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PROTECTED_ATTRIBUTE);
    // Innocuous words containing a denied substring are not denied.
    expect(() =>
      assertNoProtectedAttributes({ gracePeriodDays: 5, embrace: true }),
    ).not.toThrow();

    expect(() => assertPublicEventSafe({ answersRef: 'answers:1' })).toThrow(
      CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD,
    );
    expect(() => assertPublicEventSafe({ termsRef: 'terms:1' })).toThrow(
      CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD,
    );
    expect(() =>
      assertPublicEventSafe({ resumeUrl: 'https://example.test/r.pdf' }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD);
    expect(() =>
      assertPublicEventSafe({ x: new Map([['resume', 'secret']]) }),
    ).toThrow(CAREER_BOUNDARY_ERRORS.PRIVATE_PAYLOAD);

    let deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 20000; i += 1) {
      cursor.next = {};
      cursor = cursor.next as Record<string, unknown>;
    }
    expect(() => assertNoProtectedAttributes(deep)).not.toThrow();
  });
});
