import { HttpStatus } from '@nestjs/common';
import {
  BusinessRuleException,
  DomainException,
  ErrorCode,
  ResourceConflictException,
  ResourceNotFoundException,
} from '../../common/errors';

/**
 * Stable, client-safe errors for messaging. Messages and `details` never echo
 * message content, filenames chosen by a caller, or the other party's identity.
 */
export const MessagingErrors = {
  /** Used for both "no such thread" and "not your thread" so existence cannot be probed. */
  threadNotFound: () =>
    new ResourceNotFoundException(
      'Conversation not found',
      ErrorCode.MENTOR_MSG_THREAD_NOT_FOUND,
    ),

  scopeNotFound: () =>
    new ResourceNotFoundException(
      'No proposal or engagement found that you can message about',
      ErrorCode.MENTOR_MSG_SCOPE_NOT_FOUND,
    ),

  messageNotFound: () =>
    new ResourceNotFoundException(
      'Message not found',
      ErrorCode.MENTOR_MSG_MESSAGE_NOT_FOUND,
    ),

  flagNotFound: () =>
    new ResourceNotFoundException(
      'Flag not found',
      ErrorCode.MENTOR_MSG_FLAG_NOT_FOUND,
    ),

  scopeNotActive: () =>
    new ResourceConflictException(
      'Messaging opens only for an active proposal or engagement',
      ErrorCode.MENTOR_MSG_SCOPE_NOT_ACTIVE,
    ),

  threadClosed: (reason: string | null) =>
    new ResourceConflictException(
      'This conversation is closed and no longer accepts messages',
      ErrorCode.MENTOR_MSG_THREAD_CLOSED,
      reason ? { reason } : undefined,
    ),

  threadExpired: () =>
    new DomainException(
      'This conversation closed and its read-only period has ended',
      HttpStatus.GONE,
      ErrorCode.MENTOR_MSG_THREAD_EXPIRED,
    ),

  empty: () =>
    new BusinessRuleException(
      'A message needs text or at least one attachment',
      ErrorCode.MENTOR_MSG_EMPTY,
    ),

  idempotencyConflict: () =>
    new ResourceConflictException(
      'clientMessageId was already used with different content; use a new id for a new message',
      ErrorCode.MENTOR_MSG_IDEMPOTENCY_CONFLICT,
    ),

  attachmentRejected: (items: Array<{ uploadId: string; reason: string }>) =>
    new BusinessRuleException(
      'One or more attachments cannot be sent',
      ErrorCode.MENTOR_MSG_ATTACHMENT_REJECTED,
      { attachments: items },
    ),

  rejectedByPolicy: (code: string) =>
    new BusinessRuleException(
      'This message cannot be sent because it conflicts with conversation rules',
      ErrorCode.MENTOR_MSG_REJECTED_BY_POLICY,
      { code },
    ),

  cannotFlagOwn: () =>
    new BusinessRuleException(
      'You cannot report your own message',
      ErrorCode.MENTOR_MSG_CANNOT_FLAG_OWN,
    ),

  flagAlreadyResolved: (status: string) =>
    new ResourceConflictException(
      'This flag was already resolved differently',
      ErrorCode.MENTOR_MSG_FLAG_ALREADY_RESOLVED,
      { status },
    ),

  disabled: () =>
    new DomainException(
      'Mentorship messaging is temporarily unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.MENTOR_MSG_DISABLED,
    ),
};
