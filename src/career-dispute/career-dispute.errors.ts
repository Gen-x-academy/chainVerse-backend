import {
  BusinessRuleException,
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
  ValidationDomainException,
} from '../common/errors/domain.exception';
import { ErrorCode } from '../common/errors/error-codes.enum';

export const disputeNotFound = () =>
  new ResourceNotFoundException(
    'Dispute or disputed item is not available',
    ErrorCode.RES_CAREER_DISPUTE_NOT_FOUND,
  );
export const accessDenied = () =>
  new ForbiddenDomainException(
    'Career dispute access denied',
    ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
  );
export const invalidRequest = (message: string) =>
  new ValidationDomainException(message, ErrorCode.VAL_CAREER_DISPUTE_INVALID);
export const notAllowed = (message: string) =>
  new BusinessRuleException(message, ErrorCode.BIZ_CAREER_DISPUTE_NOT_ALLOWED);
export const invalidState = (message: string) =>
  new BusinessRuleException(
    message,
    ErrorCode.BIZ_CAREER_DISPUTE_INVALID_STATE,
  );
export const responsePending = () =>
  new BusinessRuleException(
    'The other side still has time to respond',
    ErrorCode.BIZ_CAREER_DISPUTE_RESPONSE_PENDING,
  );
export const evidenceNotShared = () =>
  new BusinessRuleException(
    'A decision may cite only evidence that both sides can see',
    ErrorCode.BIZ_CAREER_DISPUTE_EVIDENCE_NOT_SHARED,
  );
export const alreadyFiled = () =>
  new ResourceConflictException(
    'You already filed this dispute; use the appeal instead of refiling',
    ErrorCode.BIZ_CAREER_DISPUTE_ALREADY_FILED,
  );
export const subjectBusy = () =>
  new ResourceConflictException(
    'Another dispute about this item is still in progress',
    ErrorCode.BIZ_CAREER_DISPUTE_SUBJECT_BUSY,
  );
export const idempotencyConflict = () =>
  new ResourceConflictException(
    'This idempotency key was already used for different content',
    ErrorCode.BIZ_CAREER_DISPUTE_IDEMPOTENCY_CONFLICT,
  );
export const disputeChanged = () =>
  new ResourceConflictException(
    'The dispute changed since you loaded it. Reload and review it again',
    ErrorCode.BIZ_CAREER_DISPUTE_CHANGED,
  );
export const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 11000;
