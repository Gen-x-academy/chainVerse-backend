import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  registerDecorator,
  ValidateIf,
  ValidationOptions,
} from 'class-validator';
import {
  FlagReason,
  FlagResolution,
  FlagStatus,
  MESSAGING_LIMITS,
  ThreadStatus,
} from '../messaging.constants';

/** Control characters (except tab, LF, CR) and bidi overrides, which can disguise text. */

/* eslint-disable no-control-regex -- the point of this pattern is to match control characters */
const FORBIDDEN_TEXT =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
/* eslint-enable no-control-regex */

export function codePointLength(value: string): number {
  return Array.from(value).length;
}

/**
 * Plain-text field: a string with no control or bidi-override characters and
 * at most `max` code points. Markup is allowed (mentors paste code), so the
 * contract is that clients render the value as text.
 */
export function IsPlainText(max: number, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isPlainText',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          codePointLength(value) <= max &&
          !FORBIDDEN_TEXT.test(value),
        defaultMessage: (args) =>
          `${args?.property} must be plain text of at most ${max} characters without control characters`,
      },
    });
}

/**
 * NFC-normalizes strings. The global pipe runs with implicit conversion, which
 * would silently turn `42` into "42" and `{}` into "[object Object]" before
 * validation, so non-strings are restored from the raw payload and rejected.
 */
const nfc = ({
  value,
  obj,
  key,
}: {
  value: unknown;
  obj: Record<string, unknown>;
  key: string;
}) => {
  const raw = obj?.[key];
  return typeof raw === 'string' ? (value as string).normalize('NFC') : raw;
};

export class OpenThreadDto {
  @ApiPropertyOptional({
    description:
      'Proposal to message about. Send this or engagementId, not both.',
  })
  @ValidateIf((o: OpenThreadDto) => !o.engagementId)
  @IsMongoId()
  proposalId?: string;

  @ApiPropertyOptional({
    description:
      'Engagement to message about. Send this or proposalId, not both.',
  })
  @ValidateIf((o: OpenThreadDto) => !o.proposalId)
  @IsMongoId()
  engagementId?: string;
}

export class ListThreadsQueryDto {
  @ApiPropertyOptional({ enum: ThreadStatus })
  @IsOptional()
  @IsEnum(ThreadStatus)
  status?: ThreadStatus;

  @ApiPropertyOptional({ minimum: 1, maximum: MESSAGING_LIMITS.maxPageSize })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MESSAGING_LIMITS.maxPageSize)
  limit?: number;
}

export class ListMessagesQueryDto {
  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Return messages with seq greater than this. Use nextAfterSeq from the previous page.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  afterSeq?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: MESSAGING_LIMITS.maxPageSize })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MESSAGING_LIMITS.maxPageSize)
  limit?: number;
}

export class SendMessageDto {
  @ApiProperty({
    description:
      'Client-generated idempotency key, unique per sender and thread. Retrying with the same key returns the original message.',
    example: 'c0a8012e-7d3a-4f8e-9b7c-2f0f4a8d1e11',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{8,128}$/, {
    message:
      'clientMessageId must be 8 to 128 characters of letters, digits, . _ : -',
  })
  clientMessageId!: string;

  @ApiPropertyOptional({
    maxLength: MESSAGING_LIMITS.maxBodyChars,
    description: 'Plain text. Required unless attachmentIds is non-empty.',
  })
  @IsOptional()
  @Transform(nfc)
  @IsPlainText(MESSAGING_LIMITS.maxBodyChars)
  body?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MESSAGING_LIMITS.maxAttachments,
    description:
      'Ids of your own uploads that finished scanning clean. Only ids are accepted: URLs and file names are never taken from the caller.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MESSAGING_LIMITS.maxAttachments)
  @ArrayUnique()
  @IsMongoId({ each: true })
  attachmentIds?: string[];
}

export class FlagMessageDto {
  @ApiProperty({ enum: FlagReason })
  @IsEnum(FlagReason)
  reasonCode!: FlagReason;

  @ApiPropertyOptional({ maxLength: MESSAGING_LIMITS.maxNoteChars })
  @IsOptional()
  @Transform(nfc)
  @IsPlainText(MESSAGING_LIMITS.maxNoteChars)
  note?: string;
}

export class ListFlagsQueryDto {
  @ApiPropertyOptional({ enum: FlagStatus, default: FlagStatus.OPEN })
  @IsOptional()
  @IsEnum(FlagStatus)
  status?: FlagStatus;

  @ApiPropertyOptional({ minimum: 1, maximum: MESSAGING_LIMITS.maxPageSize })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MESSAGING_LIMITS.maxPageSize)
  limit?: number;
}

export class ResolveFlagDto {
  @ApiProperty({ enum: FlagResolution })
  @IsIn(Object.values(FlagResolution))
  action!: FlagResolution;

  @ApiPropertyOptional({
    enum: FlagReason,
    description: 'Recorded with a hide. Never shown as free text.',
  })
  @IsOptional()
  @IsEnum(FlagReason)
  reasonCode?: FlagReason;
}
