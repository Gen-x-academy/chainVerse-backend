import { CareerReadinessService } from './career-readiness.service';

describe('CareerReadinessService', () => {
  it('computes explainable score without protected attributes', async () => {
    const audit = { record: jest.fn().mockResolvedValue(null) } as any;
    const svc = new CareerReadinessService(audit);
    const result = await svc.compute('u1', { hasHeadline: true, hasBio: true, hasSkills: true, hasExperience: true, hasEducation: true, hasPortfolio: false, hasAvailability: true, identityVerified: true, hasOpportunitySeekingStatus: true } as any, { actorId: 'u1' } as any);
    expect(result.score).toBe(85);
    expect(result.band).toBe('ready');
    expect(result.missing).toContain('portfolio');
    expect(result.explanation[1]).toMatch(/No protected attributes/);
    expect(audit.record).toHaveBeenCalled();
  });
});
