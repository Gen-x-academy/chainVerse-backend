import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes } from 'mongoose';
import type { PreferenceChange, PreferenceState } from '../preferences.logic';

export type NotificationPreferenceDocument =
  HydratedDocument<NotificationPreference>;

/** One entry per applied change. Stored inside the preference document so the change and its audit record commit atomically. */
export interface PreferenceHistoryEntry {
  version: number;
  at: Date;
  actorId: string;
  changes: PreferenceChange[];
}

/** How many history entries are kept per user. Older ones remain in the change event log. */
export const PREFERENCE_HISTORY_LIMIT = 100;

@Schema({ timestamps: true, collection: 'mentorship_notification_preferences' })
export class NotificationPreference {
  /** Owner. The API never takes a user id from the caller, so only own preferences are reachable. */
  @Prop({ required: true, unique: true })
  userId!: string;

  /** Increments on every real change. Used for optimistic concurrency and as the audit sequence. */
  @Prop({ type: Number, default: 0 })
  version!: number;

  @Prop({ type: String, default: 'en' })
  locale!: PreferenceState['locale'];

  @Prop({ type: String, default: 'UTC' })
  timezone!: string;

  @Prop({ type: SchemaTypes.Mixed })
  quietHours!: PreferenceState['quietHours'];

  @Prop({ type: SchemaTypes.Mixed })
  categories!: PreferenceState['categories'];

  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  history!: PreferenceHistoryEntry[];

  updatedAt?: Date;
}

export const NotificationPreferenceSchema = SchemaFactory.createForClass(
  NotificationPreference,
);
