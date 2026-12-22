import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';
import { OrganizationRole } from '../common/enums/organization-role.enum';
import {
  Notification,
  type NotificationDocument,
} from '../notification/schemas/notification.schema';
import {
  OrganizationMember,
  type OrganizationMemberDocument,
} from '../organization-member/schemas/organization-member.schema';
import type { NoticeKind } from './career-dispute.schema';
import { isDuplicateKey } from './career-dispute.errors';

const MESSAGES: Record<NoticeKind, { title: string; message: string }> = {
  response_needed: {
    title: 'Your response is needed',
    message: 'A career dispute needs your response before its deadline.',
  },
  update: {
    title: 'Career dispute update',
    message: 'There is an update on a career dispute you are part of.',
  },
};

/**
 * In-app notices. They say only that something needs attention: never the
 * claim, the category, or who is involved. These are legal-process notices,
 * so user opt-outs do not apply.
 */
@Injectable()
export class DisputeNotifierService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
    @InjectModel(OrganizationMember.name)
    private readonly members: Model<OrganizationMemberDocument>,
  ) {}

  /** Referees have no account, and their contact is erased once they reply. */
  canReach(partyKey: string): boolean {
    return !partyKey.startsWith('referee:');
  }

  /** Repeatable: each recipient's row has an id derived from the notice. */
  async deliver(
    partyKey: string,
    noticeId: string,
    kind: NoticeKind,
    disputeId: string,
  ): Promise<void> {
    const id = partyKey.slice(partyKey.indexOf(':') + 1);
    const recipients = partyKey.startsWith('org:')
      ? (
          await this.members
            .find({
              organizationId: id,
              deletedAt: null,
              role: { $in: [OrganizationRole.OWNER, OrganizationRole.ADMIN] },
            })
            .exec()
        ).map((member) => member.userId)
      : [id];
    if (!recipients.length) throw new Error('NO_RECIPIENT');
    for (const userId of recipients) {
      const _id = createHash('sha256')
        .update(`career-dispute-notice:${noticeId}:${userId}`)
        .digest('hex')
        .slice(0, 24);
      try {
        await this.notifications.create({
          _id,
          userId,
          ...MESSAGES[kind],
          type: `career_dispute_${kind}`,
          metadata: { disputeId },
        });
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
  }
}
