import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditService } from '../../common/audit/audit.service';
import { AuditAction } from '../../common/audit/audit-action.enum';
import { systemAuditContext } from '../../common/audit/audit-context';
import {
  ReferralReward,
  ReferralRewardDocument,
} from '../schemas/referral-reward.schema';
import { ReferralRewardStatus } from '../domain/referral-reward-state';

/**
 * Periodic job: advance RESERVED rewards whose expiry has passed to EXPIRED.
 *
 * Runs every hour.  Uses compare-and-set (`$in: [RESERVED]`) so a reward
 * cannot be both expired and settled/disputed — whichever transition wins the
 * race takes the document.
 */
@Injectable()
export class ReferralRewardExpiryJob {
  private readonly logger = new Logger(ReferralRewardExpiryJob.name);

  constructor(
    @InjectModel(ReferralReward.name)
    private readonly rewardModel: Model<ReferralRewardDocument>,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async expireReservedRewards(): Promise<void> {
    const now = new Date();
    const ctx = systemAuditContext(`expiry-job-${now.toISOString()}`);

    const cursor = this.rewardModel
      .find({
        status: ReferralRewardStatus.RESERVED,
        expiresAt: { $lte: now },
      })
      .cursor();

    let expired = 0;
    let skipped = 0;

    for await (const reward of cursor) {
      const updated = await this.rewardModel
        .findOneAndUpdate(
          {
            _id: reward._id,
            status: ReferralRewardStatus.RESERVED,
            expiresAt: { $lte: now },
          },
          {
            $set: { status: ReferralRewardStatus.EXPIRED },
            $inc: { version: 1 },
            $push: {
              transitions: {
                from: ReferralRewardStatus.RESERVED,
                to: ReferralRewardStatus.EXPIRED,
                at: now,
                actorId: 'system',
                reason: 'retention window elapsed without conditions being met',
                version: reward.version + 1,
              },
            },
          },
          { new: true },
        )
        .exec();

      if (!updated) {
        // Another transition won the race (e.g. settled concurrently).
        skipped++;
        continue;
      }

      expired++;

      // Fire-and-forget audit and event; a failure here must not stop the loop.
      this.audit
        .record({
          action: AuditAction.CAREER_REFERRAL_REWARD_EXPIRED,
          context: ctx,
          target: { type: 'career_referral_reward', id: updated.id as string },
          before: { status: ReferralRewardStatus.RESERVED },
          after: {
            status: updated.status,
            tenantId: updated.tenantId,
            rewardId: updated.id as string,
            expiresAt: updated.expiresAt,
          },
          reason: 'expiry job: retention window elapsed',
        })
        .catch((err: unknown) =>
          this.logger.error(
            `Audit failed for expired reward ${updated.id as string}: ${String(err)}`,
          ),
        );

      this.events.emit('career.referral_reward.expired', {
        rewardId: updated.id as string,
        tenantId: updated.tenantId,
        employerId: updated.employerId,
        referralId: updated.referralId,
        status: updated.status,
        version: updated.version,
      });
    }

    if (expired > 0 || skipped > 0) {
      this.logger.log(
        `Referral reward expiry: expired=${expired} skipped=${skipped}`,
      );
    }
  }
}
