import { MentorshipProgramService } from './program/mentorship-program.service';
import { MentorshipDeliveryMode } from './program/mentorship-program.schema';
import { MentorshipFacilitatorService } from './facilitators/mentorship-facilitator.service';

describe('mentorship tenant isolation verification', () => {
  it('limits organization-scoped program discovery to the requested organization', async () => {
    const programs = [
      {
        _id: 'program-a',
        name: 'Organization A program',
        organizationId: 'org-a',
        deliveryMode: MentorshipDeliveryMode.REMOTE,
        discoveryLabels: ['remote'],
        location: null,
      },
      {
        _id: 'program-b',
        name: 'Organization B program',
        organizationId: 'org-b',
        deliveryMode: MentorshipDeliveryMode.REMOTE,
        discoveryLabels: ['remote'],
        location: null,
      },
    ];
    const find = jest.fn((filter: { organizationId?: string }) => ({
      select: () => ({
        lean: () => ({
          exec: async () =>
            programs.filter(
              (program) =>
                !filter.organizationId ||
                program.organizationId === filter.organizationId,
            ),
        }),
      }),
    }));
    const service = new MentorshipProgramService(
      { find } as never,
      { record: jest.fn() } as never,
      { record: jest.fn() } as never,
    );

    const result = await service.discover('org-a');

    expect(find).toHaveBeenCalledWith({ organizationId: 'org-a' });
    expect(result.map((program) => program.id)).toEqual(['program-a']);
    expect(result.every((program) => program.organizationId === 'org-a')).toBe(
      true,
    );
  });

  it('limits facilitator listings to the requested program', async () => {
    const assignments = [
      {
        _id: 'facilitator-a',
        programId: 'program-a',
        organizationId: 'org-a',
        userId: 'reviewer-a',
        role: 'application_reviewer',
        startsAt: new Date('2026-01-01T00:00:00.000Z'),
        endsAt: new Date('2027-01-01T00:00:00.000Z'),
        active: true,
        revokedAt: null,
      },
      {
        _id: 'facilitator-b',
        programId: 'program-b',
        organizationId: 'org-b',
        userId: 'reviewer-b',
        role: 'application_reviewer',
        startsAt: new Date('2026-01-01T00:00:00.000Z'),
        endsAt: new Date('2027-01-01T00:00:00.000Z'),
        active: true,
        revokedAt: null,
      },
    ];
    const find = jest.fn((filter: { programId: string }) => ({
      sort: () => ({
        lean: () => ({
          exec: async () =>
            assignments.filter(
              (assignment) => assignment.programId === filter.programId,
            ),
        }),
      }),
    }));
    const service = new MentorshipFacilitatorService(
      { find } as never,
      {} as never,
      { record: jest.fn() } as never,
      { record: jest.fn() } as never,
    );

    const result = await service.list('program-a', 'admin');

    expect(find).toHaveBeenCalledWith({ programId: 'program-a' });
    expect(result.map((assignment) => assignment.id)).toEqual([
      'facilitator-a',
    ]);
    expect(
      result.every(
        (assignment) =>
          assignment.programId === 'program-a' &&
          assignment.organizationId === 'org-a',
      ),
    ).toBe(true);
  });
});
