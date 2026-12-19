import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Min,
  ValidateNested,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';
import { SUPPORTED_LOCALES } from '../notice-catalog';
import type { SupportedLocale } from '../notice-catalog';
import { isValidTimeZone } from '../quiet-hours';

export function IsTimeZone(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isTimeZone',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (v: unknown) => isValidTimeZone(v),
        defaultMessage: (a) =>
          `${a?.property} must be a valid IANA time zone such as Africa/Lagos`,
      },
    });
}

/**
 * The global pipe uses implicit conversion, which would turn "no" or "false"
 * into `true`. Restore the raw JSON value so IsBoolean rejects non-booleans.
 */
const strict = ({ obj, key }: { obj: Record<string, unknown>; key: string }) =>
  obj?.[key];

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export class ChannelTogglesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(strict)
  @IsBoolean()
  in_app?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(strict)
  @IsBoolean()
  email?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(strict)
  @IsBoolean()
  push?: boolean;
}

export class CategoriesDto {
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  applications?: ChannelTogglesDto;
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  proposals?: ChannelTogglesDto;
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  sessions?: ChannelTogglesDto;
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  tasks?: ChannelTogglesDto;
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  payments?: ChannelTogglesDto;
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  safety?: ChannelTogglesDto;
  @ApiPropertyOptional({ type: ChannelTogglesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ChannelTogglesDto)
  marketing?: ChannelTogglesDto;
}

export class QuietHoursDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(strict)
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    example: '22:00',
    description: 'Local time in your time zone, HH:mm',
  })
  @IsOptional()
  @Matches(HHMM, { message: 'start must be a time like 22:00' })
  start?: string;

  @ApiPropertyOptional({
    example: '07:00',
    description:
      'Local time in your time zone, HH:mm. The window may wrap midnight.',
  })
  @IsOptional()
  @Matches(HHMM, { message: 'end must be a time like 07:00' })
  end?: string;
}

/**
 * Partial update. Send only what changes. Values are absolute (not toggles),
 * so repeating a request has no further effect.
 */
export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({
    minimum: 0,
    description:
      'If set, the update applies only when this is still the current version, otherwise 409.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedVersion?: number;

  @ApiPropertyOptional({ enum: SUPPORTED_LOCALES })
  @IsOptional()
  @IsIn(SUPPORTED_LOCALES)
  locale?: SupportedLocale;

  @ApiPropertyOptional({
    example: 'Africa/Lagos',
    description: 'IANA time zone used for quiet hours',
  })
  @IsOptional()
  @IsTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ type: QuietHoursDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => QuietHoursDto)
  quietHours?: QuietHoursDto;

  @ApiPropertyOptional({
    type: CategoriesDto,
    description:
      'Per category, per channel on/off. Channels required by a mandatory notice cannot be set to false.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CategoriesDto)
  categories?: CategoriesDto;
}

export class HistoryQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}
