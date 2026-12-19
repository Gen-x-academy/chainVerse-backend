import { Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { AuditContext, systemAuditContext } from '../../common/audit/audit-context';
import { ReadinessInputDto } from '../dto/career-verification.dto';

export interface ReadinessResult {
  score: number; // 0-100
  band: 'not_ready' | 'in_progress' | 'ready';
  missing: string[];
  checks: Record<string, boolean>;
  explanation: string[];
}

@Injectable()
export class CareerReadinessService {
  constructor(private readonly audit: AuditService) {}

  async compute(userId: string, input: ReadinessInputDto, ctx?: AuditContext): Promise<ReadinessResult> {
    const checks: Record<string, boolean> = {
      headline: !!input.hasHeadline,
      bio: !!input.hasBio,
      skills: !!input.hasSkills,
      experience: !!input.hasExperience,
      education: !!input.hasEducation,
      portfolio: !!input.hasPortfolio,
      availability: !!input.hasAvailability,
      identityVerified: !!input.identityVerified,
      opportunitySeekingStatus: !!input.hasOpportunitySeekingStatus,
    };
    // Transparent weights; no protected attributes.
    const weights: Record<string, number> = {
      headline: 10, bio: 10, skills: 20, experience: 15, education: 10, portfolio: 15, availability: 5, identityVerified: 10, opportunitySeekingStatus: 5,
    };
    const score = Object.entries(checks).reduce((sum, [k, v]) => sum + (v ? weights[k] : 0), 0);
    const missing = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    const band = score >= 80 ? 'ready' : score >= 45 ? 'in_progress' : 'not_ready';
    const explanation = [
      'Score is calculated from profile completeness and verified identity signals only.',
      'No protected attributes or hidden ranking signals are used.',
      `Completed ${Object.values(checks).filter(Boolean).length}/${Object.keys(checks).length} checks.`,
    ];
    const result = { score, band: band as ReadinessResult['band'], missing, checks, explanation };
    await this.audit.record({
      action: AuditAction.CAREER_READINESS_COMPUTED,
      context: ctx ?? systemAuditContext(),
      target: { type: 'career_readiness', id: userId },
      before: null,
      after: { score, band, missingCount: missing.length },
    });
    return result;
  }
}
