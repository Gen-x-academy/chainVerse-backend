import {
  BusinessRuleException,
  ForbiddenDomainException,
  ResourceConflictException,
  ResourceNotFoundException,
  ValidationDomainException,
} from '../common/errors/domain.exception';
import { ErrorCode } from '../common/errors/error-codes.enum';

export const programNotFound = () =>
  new ResourceNotFoundException(
    'Referral program not found',
    ErrorCode.RES_EMPLOYER_REFERRAL_PROGRAM_NOT_FOUND,
  );

export const referralNotFound = () =>
  new ResourceNotFoundException(
    'Referral is not available',
    ErrorCode.RES_EMPLOYER_REFERRAL_NOT_FOUND,
  );

export const accessDenied = () =>
  new ForbiddenDomainException(
    'Referral program access denied',
    ErrorCode.AUTH_INSUFFICIENT_PERMISSIONS,
  );

export const termsInvalid = (message: string) =>
  new ValidationDomainException(
    message,
    ErrorCode.VAL_EMPLOYER_REFERRAL_TERMS_INVALID,
  );

export const staleRevision = () =>
  new ResourceConflictException(
    'This changed since you loaded it. Reload and review it again',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_STALE_REVISION,
  );

export const idempotencyConflict = () =>
  new ResourceConflictException(
    'This idempotency key was already used for a different request',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_IDEMPOTENCY_CONFLICT,
  );

export const duplicateReferral = (message: string) =>
  new ResourceConflictException(
    message,
    ErrorCode.BIZ_EMPLOYER_REFERRAL_DUPLICATE,
  );

export const invalidState = (message: string) =>
  new BusinessRuleException(
    message,
    ErrorCode.BIZ_EMPLOYER_REFERRAL_INVALID_STATE,
  );

export const notEligible = (message: string) =>
  new BusinessRuleException(
    message,
    ErrorCode.BIZ_EMPLOYER_REFERRAL_NOT_ELIGIBLE,
  );

export const capReached = (message: string) =>
  new BusinessRuleException(
    message,
    ErrorCode.BIZ_EMPLOYER_REFERRAL_CAP_REACHED,
  );

export const undisclosedConflict = () =>
  new BusinessRuleException(
    'A conflict of interest was not disclosed',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_UNDISCLOSED_CONFLICT,
  );

export const selfReferral = () =>
  new BusinessRuleException(
    'You cannot refer yourself',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_SELF_REFERRAL,
  );

export const disclosureRequired = () =>
  new BusinessRuleException(
    'The candidate has not agreed to be disclosed to this employer',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_DISCLOSURE_REQUIRED,
  );

export const employerNotVerified = () =>
  new BusinessRuleException(
    'The employer must be active with a current domain or identity badge',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_EMPLOYER_NOT_VERIFIED,
  );

export const rewardNotFunded = () =>
  new BusinessRuleException(
    'A paid reward needs an active reward programme with matching terms',
    ErrorCode.BIZ_EMPLOYER_REFERRAL_REWARD_NOT_FUNDED,
  );

export const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 11000;
