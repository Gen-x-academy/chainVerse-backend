import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppLoggerModule } from './logger/logger.module';
import { JwtModule } from '@nestjs/jwt';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { MongooseModule } from '@nestjs/mongoose';
import { AppController } from './app.controller';
import appConfig from './config/app.config';
import { envValidationSchema } from './common/config/env.validation';
import { AppService } from './app.service';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { AuditModule } from './common/audit/audit.module';
import { WorkerModule } from './worker/worker.module';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { MetricsModule } from './metrics/metrics.module';
import { TracingModule } from './tracing/tracing.module';
import { EmailModule } from './email/email.module';
import { StellarModule } from './stellar/stellar.module';
import { MentorshipConfigModule } from './mentorship-config/mentorship-config.module';
import { AppCacheModule } from './cache/app-cache.module';
import { SessionModule } from './session/session.module';
import { SessionService } from './session/session.service';
import { StreakModule } from './session/streak.module';
import { ProjectFundingModule } from './project-funding/project-funding.module';
import { CapstoneConductModule } from './capstone-conduct/capstone-conduct.module';
import { CapstoneGuardianConsentModule } from './capstone-guardian-consent/capstone-guardian-consent.module';
import { CharterAcceptanceModule } from './capstone-conduct/charter-acceptance/charter-acceptance.module';
import { ProjectMilestonesModule } from './project-milestones/project-milestones.module';

// Auth modules
import { StudentAuthModule } from './student-auth/student-auth.module';
import { AdminAuthModule } from './admin-auth/admin-auth.module';
import { GoogleAuthModule } from './google-auth/google-auth.module';
import { TutorJwtAuthModule } from './tutor-jwt-auth/tutor-jwt-auth.module';

// Tutor modules
import { TutorModule } from './tutor/tutor.module';
import { TutorCourseModule } from './tutor-course/tutor-course.module';
import { TutorAccountSettingsModule } from './tutor-account-settings/tutor-account-settings.module';
import { TutorReportsAnalyticsModule } from './tutor-reports-analytics/tutor-reports-analytics.module';

// Course modules
import { AdminCourseModule } from './admin-course/admin-course.module';
import { CourseDiscoveryModule } from './course-discovery/course-discovery.module';
import { CurriculumModule } from './curriculum/curriculum.module';
import { CourseRatingsFeedbackModule } from './course-ratings-feedback/course-ratings-feedback.module';
import { CourseCategorizationFilteringModule } from './course-categorization-filtering/course-categorization-filtering.module';
import { CourseCertificationNftAchievementsModule } from './course-certification-nft-achievements/course-certification-nft-achievements.module';
import { CoursePerformanceLeaderboardModule } from './course-performance-leaderboard/course-performance-leaderboard.module';
import { CourseReportsAnalyticsModule } from './course-reports-analytics/course-reports-analytics.module';
import { CourseAnalyticsModule } from './course-analytics/course-analytics.module';

// Student modules
import { StudentSavedCoursesModule } from './student-saved-courses/student-saved-courses.module';
import { StudentCartModule } from './student-cart/student-cart.module';
import { StudentEnrollmentModule } from './student-enrollment/student-enrollment.module';
// Mentorship modules
import { MentorshipApplicationsModule } from './mentorship-applications/mentorship-applications.module';
// Scholarship finance
import { ScholarshipFinanceModule } from './scholarship-finance/scholarship-finance.module';
// Platform extras imported by student flows
import { EventsModule } from './events/events.module';
import { ScholarshipOutboxModule } from './scholarship-outbox/scholarship-outbox.module';
import { LibraryCirculationModule } from './library-circulation/library-circulation.module';
import { StudentAccountSettingsModule } from './student-account-settings/student-account-settings.module';
import { StudentCertificateNameChangeRequestModule } from './student-certificate-name-change-request/student-certificate-name-change-request.module';
import { StudentReportsAnalyticsModule } from './student-reports-analytics/student-reports-analytics.module';

// Admin modules
import { AdminFinancialAidManagementModule } from './admin-financial-aid-management/admin-financial-aid-management.module';
import { AdminModeratorAccountSettingsModule } from './admin-moderator-account-settings/admin-moderator-account-settings.module';

// Platform / feature modules
import { HealthModule } from './health/health.module';
import { NotificationModule } from './notification/notification.module';
import { FinancialAidModule } from './financial-aid/financial-aid.module';
import { OrganizationModule } from './organization/organization.module';
import { OrganizationMemberModule } from './organization-member/organization-member.module';
import { OrganizationUserModule } from './organization-user/organization-user.module';
import { SubscriptionPlanModule } from './subscription-plan/subscription-plan.module';
import { BadgeModule } from './badge/badge.module';
import { PointsModule } from './points/points.module';
import { GamificationPointsModule } from './gamification-points/gamification-points.module';
import { CertificateSocialSharingModule } from './certificate-social-sharing/certificate-social-sharing.module';
import { CertificationModule } from './certification/certification.module';
import { ContactMessageModule } from './contact-message/contact-message.module';
import { FaqManagementModule } from './faq-management/faq-management.module';
import { PrivacyPolicyManagementModule } from './privacy-policy-management/privacy-policy-management.module';
import { TermsConditionsManagementModule } from './terms-conditions-management/terms-conditions-management.module';
import { AboutManagementModule } from './about-management/about-management.module';
import { MentorshipModule } from './mentorship/mentorship.module';
import { PrivateTutoringBookingsModule } from './private-tutoring-bookings/private-tutoring-bookings.module';
import { RemovalRequestModule } from './removal-request/removal-request.module';
import { ReportAbuseModule } from './report-abuse/report-abuse.module';
import { ReportsModule } from './reports/reports.module';
import { MentorshipLifecycleModule } from './mentorship/lifecycle/mentorship-lifecycle.module';
import { IdempotencyModule } from './idempotency/idempotency.module';
import { VerificationModule } from './verification/verification.module';
import { WebhookSecurityModule } from './webhook-security/webhook-security.module';
import { ScholarshipsModule } from './scholarships/scholarships.module';
import { ScholarshipModule } from './scholarship/scholarship.module';
import { ScholarshipDisbursementModule } from './scholarship-disbursement/scholarship-disbursement.module';
import { ScholarshipStudentDashboardModule } from './scholarship-student-dashboard/scholarship-student-dashboard.module';
import { ScholarshipSponsorDashboardModule } from './scholarship-sponsor-dashboard/scholarship-sponsor-dashboard.module';
import { ScholarshipReviewerDashboardModule } from './scholarship-reviewer-dashboard/scholarship-reviewer-dashboard.module';
import { ScholarshipFinanceStatementModule } from './scholarship-finance-statement/scholarship-finance-statement.module';
import { ProposalReviewModule } from './proposal-review/proposal-review.module';
import { ELibraryModule } from './e-library/e-library.module';
// Mentorship modules (MENTOR program module — single canonical import)
import { DigitalRenditionsModule } from './digital-renditions/digital-renditions.module';
import { MentorshipDeliverablesModule } from './mentorship-deliverables/mentorship-deliverables.module';
import { MentorshipTimelineModule } from './mentorship-timeline/mentorship-timeline.module';
import { MentorshipGoalsModule } from './mentorship-goals/mentorship-goals.module';
import { MentorshipConsentModule } from './mentorship-consent/mentorship-consent.module';
import { MentorshipBlockingModule } from './mentorship/blocking/blocking.module';
import { MentorshipReconciliationModule } from './mentorship/reconciliation/mentorship-reconciliation.module';
import { MentorshipSafetyCenterModule } from './mentorship/safety-center/safety-center.module';
import { MentorshipMessagingModule } from './mentorship/messaging/mentorship-messaging.module';
import { NotificationPreferencesModule } from './mentorship/notification-preferences/notification-preferences.module';
import { LifecycleNotificationsModule } from './mentorship/lifecycle-notifications/lifecycle-notifications.module';
import { MentorshipRefundModule } from './mentorship/refunds/mentorship-refund.module';
import { ProjectPlanningModule } from './project-planning/project-planning.module';

// Mentorship
import { MentorshipActionsModule } from './mentorship-actions/mentorship-actions.module';
import { MentorshipReputationModule } from './mentorship-reputation/mentorship-reputation.module';
// Mentorship operations dashboards (MENTOR-114/115/116)
import { MentorshipOperationsModule } from './mentorship/operations/mentorship-operations.module';
import { ReviewOutcomesModule } from './review-outcomes/review-outcomes.module';
// Project workspace (CAPSTONE-065/066/067/068)
import { ProjectWorkspaceModule } from './project-workspace/project-workspace.module';
// Work Breakdown Structures (CAPSTONE-058)
import { WorkBreakdownModule } from './work-breakdown/work-breakdown.module';
// Project Charters (CAPSTONE-049)
import { ProjectChartersModule } from './project-charters/project-charters.module';
// Project charter amendments (CAPSTONE-052)
import { CharterAmendmentsModule } from './project-charter-amendments/charter-amendments.module';
// Team rematching workflow (CAPSTONE-048)
import { TeamRematchingModule } from './team-rematching/team-rematching.module';
// Capstone proposals (CAPSTONE-038/039/040/046)
import { CapstoneProposalModule } from './capstone-proposal/capstone-proposal.module';
// Project teams (CAPSTONE-041/042/043/044)
import { ProjectTeamsModule } from './project-teams/project-teams.module';
// Proposal questions (CAPSTONE-035), evidence (CAPSTONE-036), eligibility (CAPSTONE-037)
import { ProposalQuestionsModule } from './proposal-questions/proposal-questions.module';
import { ProposalEvidenceModule } from './proposal-evidence/proposal-evidence.module';
import { ProposalEligibilityModule } from './proposal-eligibility/proposal-eligibility.module';
// Team conflicts of interest (CAPSTONE-045)
import { TeamConflictsModule } from './team-conflicts/team-conflicts.module';
// Research theme subscriptions (CAPSTONE-031)
import { ResearchThemeSubscriptionsModule } from './research-theme-subscriptions/research-theme-subscriptions.module';
// Capstone proposal drafts and autosave revisions (CAPSTONE-033/034)
import { CapstoneProposalsModule } from './capstone-proposals/capstone-proposals.module';
// Public discovery protection (CAPSTONE-032)
import { DiscoveryProtectionModule } from './discovery-protection/discovery-protection.module';
// Team membership changes (CAPSTONE-047)
import { TeamMembershipModule } from './team-membership/team-membership.module';
import { CareerModule } from './career/career.module';
import { CareerEmployerModule } from './career-employer/career-employer.module';
import { CareerVerificationModule } from './career-verification/career-verification.module';
import { CareerWorkspaceModule } from './career-workspace/career-workspace.module';
import { CareerReferralModule } from './career-referral/career-referral.module';
import { CareerDisputeModule } from './career-dispute/career-dispute.module';
import { CareerReferralProgramModule } from './career-referral-program/career-referral-program.module';
import { CareerAttestationModule } from './career-attestation/career-attestation.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
      validationSchema: envValidationSchema,
    }),
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.get<string>('redis.url');
        return {
          throttlers: [{ ttl: 60_000, limit: 10 }],
          ...(redisUrl && {
            storage: new ThrottlerStorageRedisService(redisUrl),
          }),
        };
      },
      inject: [ConfigService],
    }),
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwtSecret'),
        signOptions: { algorithm: 'HS256' },
      }),
      inject: [ConfigService],
    }),
    AppCacheModule,
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('mongoUri'),
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 10000,
      }),
      inject: [ConfigService],
    }),
    AppLoggerModule,
    // Global: exports AuditService to every feature module.
    AuditModule,
    WorkerModule,
    MetricsModule,
    TracingModule,
    EmailModule,
    StellarModule,
    MentorshipConfigModule,
    SessionModule,
    StreakModule,
    // Auth
    StudentAuthModule,
    AdminAuthModule,
    GoogleAuthModule,
    TutorJwtAuthModule,
    // Tutor
    TutorModule,
    TutorCourseModule,
    TutorAccountSettingsModule,
    TutorReportsAnalyticsModule,
    // Course
    AdminCourseModule,
    CurriculumModule,
    CourseDiscoveryModule,
    CourseRatingsFeedbackModule,
    CourseCategorizationFilteringModule,
    CourseCertificationNftAchievementsModule,
    CoursePerformanceLeaderboardModule,
    CourseReportsAnalyticsModule,
    CourseAnalyticsModule,
    // Student
    StudentSavedCoursesModule,
    StudentCartModule,
    StudentEnrollmentModule,
    // Mentorship (MENTOR-032/033/034)
    MentorshipModule,
    // Mentorship
    MentorshipModule,
    MentorshipApplicationsModule,
    MentorshipActionsModule,
    MentorshipReputationModule,
    MentorshipLifecycleModule,
    MentorshipOperationsModule,
    MentorshipDeliverablesModule,
    MentorshipTimelineModule,
    MentorshipGoalsModule,
    MentorshipConsentModule,
    MentorshipBlockingModule,
    MentorshipRefundModule,
    MentorshipSafetyCenterModule,
    MentorshipMessagingModule,
    NotificationPreferencesModule,
    LifecycleNotificationsModule,
    MentorshipReconciliationModule,
    EventsModule,
    LibraryCirculationModule,
    // Scholarship finance
    ScholarshipFinanceModule,
    // E-Library + student reporting
    ELibraryModule,
    StudentAccountSettingsModule,
    StudentCertificateNameChangeRequestModule,
    StudentReportsAnalyticsModule,
    // Admin
    AdminFinancialAidManagementModule,
    AdminModeratorAccountSettingsModule,
    // Platform features
    HealthModule,
    NotificationModule,
    FinancialAidModule,
    OrganizationModule,
    OrganizationMemberModule,
    OrganizationUserModule,
    SubscriptionPlanModule,
    BadgeModule,
    PointsModule,
    GamificationPointsModule,
    CertificateSocialSharingModule,
    CertificationModule,
    ContactMessageModule,
    FaqManagementModule,
    PrivacyPolicyManagementModule,
    TermsConditionsManagementModule,
    AboutManagementModule,
    MentorshipActionsModule,
    MentorshipOperationsModule,
    PrivateTutoringBookingsModule,
    RemovalRequestModule,
    ReportAbuseModule,
    ReportsModule,
    WebhookSecurityModule,
    IdempotencyModule,
    VerificationModule,
    // Scholarship domain
    ScholarshipsModule,
    DigitalRenditionsModule,
    ScholarshipModule,
    ScholarshipDisbursementModule,
    ScholarshipOutboxModule,
    // Scholarship dashboards
    ScholarshipStudentDashboardModule,
    ScholarshipSponsorDashboardModule,
    ScholarshipReviewerDashboardModule,
    ScholarshipFinanceStatementModule,
    MentorshipGoalsModule,
    MentorshipConsentModule,
    ReviewOutcomesModule,
    ProjectPlanningModule,
    ProposalReviewModule,
    MentorshipGoalsModule,
    MentorshipConsentModule,
    ProjectFundingModule,
    ProjectMilestonesModule,
    CapstoneConductModule,
    CapstoneGuardianConsentModule,
    CharterAcceptanceModule,
    MentorshipOperationsModule,
    ProjectWorkspaceModule,
    WorkBreakdownModule,
    ProjectChartersModule,
    CharterAmendmentsModule,
    TeamRematchingModule,
    CapstoneProposalModule,
    ProjectTeamsModule,
    ProposalQuestionsModule,
    ProposalEvidenceModule,
    ProposalEligibilityModule,
    TeamConflictsModule,
    ResearchThemeSubscriptionsModule,
    CapstoneProposalsModule,
    DiscoveryProtectionModule,
    TeamMembershipModule,
    CareerModule,
    CareerEmployerModule,
    CareerVerificationModule,
    CareerWorkspaceModule,
    CareerReferralModule,
    CareerDisputeModule,
    CareerReferralProgramModule,
    CareerAttestationModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    SessionService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
