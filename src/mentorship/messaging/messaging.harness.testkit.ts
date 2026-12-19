import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { Types } from 'mongoose';
import { AllExceptionsFilter } from '../../common/filters/http-exception.filter';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { SessionService } from '../../session/session.service';
import { WorkerUpload } from '../../worker/schemas/worker-upload.schema';
import { UploadStatus } from '../../worker/upload.constants';
import { MetricsService } from '../../metrics/metrics.service';
import { MentorshipBlockingService } from '../blocking/blocking.service';
import { EngagementStatus, ProposalStatus } from '../mentorship.constants';
import { MentorshipErrors } from '../mentorship.errors';
import { MatchProposal } from '../schemas/match-proposal.schema';
import { MentorshipEngagement } from '../schemas/mentorship-engagement.schema';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import { Doc, InMemoryModel } from '../testing/in-memory-model.testkit';
import {
  MESSAGE_MODERATION_HOOKS,
  MessageModerationHook,
  MessageModerationRunner,
} from './message-moderation';
import { MessagingAccessPolicy } from './messaging-access.policy';
import { MessagingAttachmentPolicy } from './messaging-attachment.policy';
import { MentorshipMessagingController } from './mentorship-messaging.controller';
import { MentorshipMessagingRetentionService } from './mentorship-messaging-retention.service';
import { MentorshipMessagingService } from './mentorship-messaging.service';
import { MessagingFlag } from './schemas/messaging-flag.schema';
import { MessagingMessage } from './schemas/messaging-message.schema';
import { MessagingThread } from './schemas/messaging-thread.schema';

export const SECRET = 'test-secret';

export interface HarnessOptions {
  env?: Record<string, string>;
  hooks?: MessageModerationHook[];
  blocked?: (a: string, b: string) => boolean;
}

export async function buildMessagingHarness(opts: HarnessOptions = {}) {
  const models = {
    threads: new InMemoryModel({
      unique: [{ fields: ['proposalId'] }],
      defaults: () => ({
        lastSeq: 0,
        engagementId: null,
        closedReason: null,
        closedAt: null,
        retentionUntil: null,
        purgedAt: null,
        lastMessageAt: null,
        lastReconciledAt: null,
        status: 'open',
      }),
    }),
    messages: new InMemoryModel({
      unique: [
        { fields: ['threadId', 'seq'] },
        { fields: ['threadId', 'senderId', 'clientMessageId'] },
      ],
      defaults: () => ({
        attachments: [],
        flagged: false,
        hidden: false,
        hiddenAt: null,
        hiddenBy: null,
      }),
    }),
    flags: new InMemoryModel({
      unique: [{ fields: ['messageId', 'reporterId'] }],
      defaults: () => ({
        status: 'open',
        note: null,
        resolution: null,
        resolutionReason: null,
        reviewedBy: null,
        reviewedAt: null,
      }),
    }),
    proposals: new InMemoryModel(),
    engagements: new InMemoryModel(),
    uploads: new InMemoryModel(),
  };

  const metrics = { increment: jest.fn() };
  const blocking = {
    assertNotBlocked: jest.fn((a: string, b: string) => {
      if (opts.blocked?.(a, b))
        return Promise.reject(MentorshipErrors.blocked());
      return Promise.resolve();
    }),
  };

  const moduleRef = await Test.createTestingModule({
    imports: [
      JwtModule.register({ secret: SECRET }),
      ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100_000 }]),
    ],
    controllers: [MentorshipMessagingController],
    providers: [
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      {
        provide: ConfigService,
        useValue: {
          get: (k: string) => (k === 'jwtSecret' ? SECRET : opts.env?.[k]),
        },
      },
      { provide: SessionService, useValue: {} },
      { provide: MetricsService, useValue: metrics },
      MentorshipTelemetry,
      { provide: MentorshipBlockingService, useValue: blocking },
      { provide: MESSAGE_MODERATION_HOOKS, useValue: opts.hooks ?? [] },
      {
        provide: getModelToken(MessagingThread.name),
        useValue: models.threads,
      },
      {
        provide: getModelToken(MessagingMessage.name),
        useValue: models.messages,
      },
      { provide: getModelToken(MessagingFlag.name), useValue: models.flags },
      {
        provide: getModelToken(MatchProposal.name),
        useValue: models.proposals,
      },
      {
        provide: getModelToken(MentorshipEngagement.name),
        useValue: models.engagements,
      },
      { provide: getModelToken(WorkerUpload.name), useValue: models.uploads },
      MessagingAccessPolicy,
      MessagingAttachmentPolicy,
      MessageModerationRunner,
      MentorshipMessagingService,
      MentorshipMessagingRetentionService,
    ],
  }).compile();

  const app: INestApplication = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      stopAtFirstError: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.init();
  // One real listener: supertest would otherwise open an ephemeral server per concurrent request.
  await app.listen(0);

  const jwt = moduleRef.get(JwtService);
  const token = (sub: string, role = 'student') =>
    jwt.sign({ sub, email: `${sub}@t.test`, role });

  return {
    app,
    moduleRef,
    models,
    metrics,
    blocking,
    token,
    service: moduleRef.get(MentorshipMessagingService),
    retention: moduleRef.get(MentorshipMessagingRetentionService),
    /** Seed a proposal (+ optional engagement) with fixed participants. */
    seedScope(
      o: {
        status?: ProposalStatus;
        engagement?: EngagementStatus | null;
        mentor?: string;
        mentee?: string;
        closedAt?: Date;
        engagementUpdatedAt?: Date;
      } = {},
    ) {
      const proposal = models.proposals.seed({
        mentorId: o.mentor ?? 'mentor-1',
        menteeId: o.mentee ?? 'mentee-1',
        programId: 'program-1',
        status: o.status ?? ProposalStatus.PENDING,
        closedAt: o.closedAt ?? null,
        engagementId: null,
      });
      let engagement: Doc | null = null;
      if (o.engagement) {
        engagement = models.engagements.seed({
          proposalId: String(proposal._id),
          status: o.engagement,
          ...(o.engagementUpdatedAt
            ? { updatedAt: o.engagementUpdatedAt }
            : {}),
        });
      }
      return { proposal, engagement };
    },
    seedUpload(o: {
      owner: string;
      status?: UploadStatus;
      mime?: string;
      size?: number;
      name?: string;
    }) {
      return models.uploads.seed({
        ownerId: o.owner,
        status: o.status ?? UploadStatus.CLEAN,
        mimeType: o.mime ?? 'application/pdf',
        size: o.size ?? 1000,
        originalName: o.name ?? 'notes.pdf',
        sha256: 'a'.repeat(64),
        storageKey: 'SECRET/STORAGE/KEY',
      });
    },
    async close() {
      await app.close();
    },
  };
}

export const newId = () => new Types.ObjectId().toHexString();

/** Collects everything written through Nest's Logger so tests can assert content never appears. */
export function captureLogs(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map(
    (m) =>
      jest
        .spyOn(Logger.prototype, m)
        .mockImplementation((...args: unknown[]) => {
          lines.push(JSON.stringify(args));
        }),
  );
  return { lines, restore: () => spies.forEach((s) => s.mockRestore()) };
}

export { Reflector };
