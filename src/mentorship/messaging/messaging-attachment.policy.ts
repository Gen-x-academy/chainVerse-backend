import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { UploadStatus } from '../../worker/upload.constants';
import {
  WorkerUpload,
  WorkerUploadDocument,
} from '../../worker/schemas/worker-upload.schema';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';
import {
  MESSAGING_ATTACHMENT_MIME_TYPES,
  MESSAGING_LIMITS,
} from './messaging.constants';
import { MessagingErrors } from './messaging.errors';
import type { MessageAttachmentRef } from './schemas/messaging-message.schema';

export type AttachmentRejectionReason =
  | 'not_found'
  | 'not_clean'
  | 'type_not_allowed'
  | 'too_large';

/**
 * Attachment policy: a message may only point at the sender's own uploads
 * that have already been scanned clean, are an allowed type and fit the size
 * cap. Callers send ids; everything else is read from the upload record, so
 * a caller cannot choose a URL, a file name or another user's file.
 *
 * "Not yours" is reported as `not_found`, the same as a missing id.
 */
@Injectable()
export class MessagingAttachmentPolicy {
  constructor(
    @InjectModel(WorkerUpload.name)
    private readonly uploads: Model<WorkerUploadDocument>,
    private readonly telemetry: MentorshipTelemetry,
  ) {}

  async resolve(
    senderId: string,
    uploadIds: string[],
  ): Promise<MessageAttachmentRef[]> {
    if (uploadIds.length === 0) return [];
    if (uploadIds.length > MESSAGING_LIMITS.maxAttachments) {
      throw MessagingErrors.attachmentRejected(
        uploadIds.map((uploadId) => ({ uploadId, reason: 'too_many' })),
      );
    }

    const rows = await this.uploads
      .find({ _id: { $in: uploadIds } })
      .lean()
      .exec();
    const byId = new Map(rows.map((r) => [String(r._id), r]));

    const refs: MessageAttachmentRef[] = [];
    const rejected: Array<{
      uploadId: string;
      reason: AttachmentRejectionReason;
    }> = [];

    for (const uploadId of uploadIds) {
      const row = byId.get(uploadId);
      let reason: AttachmentRejectionReason | null = null;
      if (!row || row.ownerId !== senderId) reason = 'not_found';
      else if (row.status !== UploadStatus.CLEAN) reason = 'not_clean';
      else if (!MESSAGING_ATTACHMENT_MIME_TYPES.includes(row.mimeType))
        reason = 'type_not_allowed';
      else if (row.size > MESSAGING_LIMITS.maxAttachmentBytes)
        reason = 'too_large';

      if (reason) {
        rejected.push({ uploadId, reason });
        continue;
      }
      refs.push({
        uploadId,
        name: row!.originalName,
        mimeType: row!.mimeType,
        sizeBytes: row!.size,
        sha256: row!.sha256,
      });
    }

    if (rejected.length > 0) {
      for (const r of rejected) {
        this.telemetry.count('mentorship_messaging_rejected_total', {
          reason: `attachment_${r.reason}`,
        });
      }
      throw MessagingErrors.attachmentRejected(rejected);
    }
    return refs;
  }
}
