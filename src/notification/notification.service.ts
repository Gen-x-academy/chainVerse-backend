import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { UpdateNotificationDto } from './dto/update-notification.dto';
import {
  Notification,
  NotificationDocument,
} from './schemas/notification.schema';
import { PaginationService } from '../common/pagination/pagination.service';
import { FindNotificationsDto } from './dto/find-notifications.dto';

/** Events that must always be delivered regardless of user opt-outs. */
const MANDATORY_EVENTS = new Set(['welcome', 'password_reset', 'security']);

/**
 * Team invitation / acceptance notification types (CAPSTONE-042 / CAPSTONE-043).
 * These are delivered through the standard preference checks and must never
 * carry private project context (proposal text, research notes, identity or
 * financial details) in their payload.
 */
export const TEAM_NOTIFICATION_TYPES = {
  INVITATION_RECEIVED: 'team_invitation_received',
  INVITATION_ACCEPTED: 'team_invitation_accepted',
  INVITATION_DECLINED: 'team_invitation_declined',
  INVITATION_EXPIRED: 'team_invitation_expired',
  ACCEPTANCE_PENDING: 'team_acceptance_pending',
  TEAM_ACTIVATED: 'team_activated',
} as const;

export type TeamNotificationType =
  (typeof TEAM_NOTIFICATION_TYPES)[keyof typeof TEAM_NOTIFICATION_TYPES];

/**
 * Allow-list of fields permitted in team-related notification payloads.
 * Anything outside this list is stripped before persistence so that private
 * project, identity, safety or financial content never reaches a notification
 * record or downstream log.
 */
const TEAM_NOTIFICATION_ALLOWED_FIELDS = new Set([
  'teamId',
  'projectId',
  'invitationId',
  'role',
  'status',
  'expiresAt',
  'termId',
  'decision',
  'reasonCode',
]);

/** Keys that are always stripped from team notification payloads. */
const TEAM_NOTIFICATION_BLOCKED_FIELDS = new Set([
  'proposal',
  'proposalText',
  'researchNotes',
  'notes',
  'description',
  'summary',
  'email',
  'phone',
  'walletAddress',
  'address',
  'identity',
  'identityNumber',
  'documentNumber',
  'bankAccount',
  'paymentDetails',
  'amount',
  'financials',
  'safety',
  'safetyReport',
  'privateContext',
]);

/**
 * CAPSTONE-031: research theme subscription alerts are consent-aware and
 * must respect user opt-outs (they are never mandatory).
 */
export const RESEARCH_THEME_ALERT_TYPE = 'research_theme_alert';

/**
 * Minimal shape of user account-settings documents used for preference checks.
 * Both student and tutor settings share this surface.
 */
interface UserPreferences {
  emailNotifications?: boolean;
}

@Injectable()
export class NotificationService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly paginationService: PaginationService,
  ) {}

  /**
   * Resolve whether a notification should be dispatched for the given user.
   *
   * - Mandatory event types (security, password_reset, welcome) are always
   *   delivered and bypass opt-out settings.
   * - For all other types the caller MAY pass the user's stored preferences;
   *   when `prefs.emailNotifications` is explicitly `false` the notification
   *   is silently skipped.
   * - When no preferences are provided the notification is created (safe
   *   default: opt-in).
   */
  private shouldSend(type: string | undefined, prefs?: UserPreferences): boolean {
    if (type && MANDATORY_EVENTS.has(type)) return true;
    if (prefs && prefs.emailNotifications === false) return false;
    return true;
  }

  /**
   * Returns true when the given notification type belongs to the team
   * invitation / acceptance family.
   */
  isTeamNotificationType(type: string | undefined): boolean {
    if (!type) return false;
    return (Object.values(TEAM_NOTIFICATION_TYPES) as string[]).includes(type);
  }

  /**
   * Build a privacy-safe payload for a team notification.
   *
   * Only allow-listed, non-sensitive fields are retained. Blocked fields are
   * always removed even if they appear in the allow-list, and any unknown
   * field is dropped. This guarantees that private proposal, research,
   * identity, safety and financial content never enters a notification record.
   */
  private sanitizeTeamPayload(
    payload: Record<string, unknown>,
  ): Record<string, unknown> {
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (TEAM_NOTIFICATION_BLOCKED_FIELDS.has(key)) continue;
      if (!TEAM_NOTIFICATION_ALLOWED_FIELDS.has(key)) continue;
      if (value === undefined || value === null) continue;
      safe[key] = value;
    }
    return safe;
  }

  /**
   * Create a team invitation / acceptance notification with a sanitized
   * payload. Private project context is stripped before persistence.
   */
  async createTeamNotification(
    payload: CreateNotificationDto & { data?: Record<string, unknown> },
    prefs?: UserPreferences,
  ): Promise<Notification | null> {
    if (!this.isTeamNotificationType(payload.type)) {
      throw new Error(
        `Unsupported team notification type: ${String(payload.type)}`,
      );
    }
    const sanitized: CreateNotificationDto = {
      ...payload,
      data: payload.data ? this.sanitizeTeamPayload(payload.data) : undefined,
    };
    return this.create(sanitized, prefs);
  }

  /**
   * Create a notification after enforcing the recipient's channel preferences.
   *
   * Pass the user's `prefs` from their account-settings document so that
   * opt-outs are respected before any record is persisted.
   */
  async create(
    payload: CreateNotificationDto,
    prefs?: UserPreferences,
  ): Promise<Notification | null> {
    if (!this.shouldSend(payload.type, prefs)) {
      return null;
    }
    const notification = new this.notificationModel(payload);
    return notification.save();
  }

  /**
   * CAPSTONE-031: dispatch a research theme alert with consent enforcement and
   * idempotent deduplication.
   *
   * - Respects the recipient's opt-out preferences (never mandatory).
   * - When a `dedupKey` is supplied, an existing notification with the same
   *   `userId` + `dedupKey` is returned instead of creating a duplicate, so
   *   concurrent requests and retries cannot produce duplicate alerts.
   * - Uses an atomic upsert on the unique `(userId, dedupKey)` index to stay
   *   safe under concurrency.
   */
  async createResearchThemeAlert(
    payload: CreateNotificationDto,
    prefs?: UserPreferences,
    dedupKey?: string,
  ): Promise<Notification | null> {
    const alertPayload: CreateNotificationDto = {
      ...payload,
      type: RESEARCH_THEME_ALERT_TYPE,
    };

    if (!this.shouldSend(alertPayload.type, prefs)) {
      return null;
    }

    if (!dedupKey) {
      const notification = new this.notificationModel(alertPayload);
      return notification.save();
    }

    const filter = { userId: alertPayload.userId, dedupKey };
    const update = {
      $setOnInsert: { ...alertPayload, dedupKey },
    };

    try {
      const result = await this.notificationModel
        .findOneAndUpdate(filter, update, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        })
        .exec();
      return result;
    } catch (error: any) {
      // Duplicate key race: another concurrent request inserted first.
      if (error?.code === 11000) {
        return this.notificationModel.findOne(filter).exec();
      }
      throw error;
    }
  }

  async findAll(paginationDto: FindNotificationsDto) {
    return this.paginationService.paginate(
      this.notificationModel,
      paginationDto,
    );
  }

  async findByUserId(userId: string, paginationDto: FindNotificationsDto) {
    return this.paginationService.paginate(
      this.notificationModel,
      paginationDto,
      { userId },
    );
  }

  async findOne(id: string): Promise<NotificationDocument> {
    const notification = await this.notificationModel.findById(id).exec();
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    return notification;
  }

  async update(
    id: string,
    payload: UpdateNotificationDto,
  ): Promise<Notification> {
    const notification = await this.notificationModel
      .findByIdAndUpdate(id, payload, { new: true })
      .exec();
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    return notification;
  }

  async markAsRead(id: string): Promise<Notification> {
    const notification = await this.notificationModel
      .findByIdAndUpdate(id, { isRead: true }, { new: true })
      .exec();
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    return notification;
  }

  async remove(id: string): Promise<{ id: string; deleted: boolean }> {
    const result = await this.notificationModel.findByIdAndDelete(id).exec();
    if (!result) {
      throw new NotFoundException('Notification not found');
    }
    return { id, deleted: true };
  }
}