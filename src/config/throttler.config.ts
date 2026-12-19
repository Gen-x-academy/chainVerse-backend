import { ConfigService } from '@nestjs/config';
import { ThrottlerModuleOptions } from '@nestjs/throttler';
import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';

/**
 * Named throttler profiles used by the public discovery protection layer
 * (CAPSTONE-032). The global throttlers below keep the per-role limits
 * defined in the environment (see #401), while the discovery profiles are
 * applied explicitly by the discovery-protection guards on public read
 * endpoints so that normal browsing stays generous and scraping/bot traffic
 * is constrained.
 */
export const DISCOVERY_THROTTLER_NAMES = {
  /** Generous budget for ordinary anonymous browsing of discovery endpoints. */
  BROWSE: 'discovery-browse',
  /** Stricter budget for enumeration-prone endpoints (search, pagination, filters). */
  ENUMERATION: 'discovery-enumeration',
  /** Stricter budget for clients identified as bots / automated scrapers. */
  BOT: 'discovery-bot',
  /** Very strict budget for expensive aggregate/listing endpoints. */
  EXPENSIVE: 'discovery-expensive',
} as const;

export type DiscoveryThrottlerName =
  (typeof DISCOVERY_THROTTLER_NAMES)[keyof typeof DISCOVERY_THROTTLER_NAMES];

export interface DiscoveryThrottleProfile {
  name: DiscoveryThrottlerName;
  ttl: number;
  limit: number;
}

export interface DiscoveryThrottleProfiles {
  browse: DiscoveryThrottleProfile;
  enumeration: DiscoveryThrottleProfile;
  bot: DiscoveryThrottleProfile;
  expensive: DiscoveryThrottleProfile;
}

const DEFAULT_DISCOVERY_PROFILES: DiscoveryThrottleProfiles = {
  // Normal browsing: ~120 requests per minute.
  browse: {
    name: DISCOVERY_THROTTLER_NAMES.BROWSE,
    ttl: 60_000,
    limit: 120,
  },
  // Enumeration resistance: ~30 requests per minute.
  enumeration: {
    name: DISCOVERY_THROTTLER_NAMES.ENUMERATION,
    ttl: 60_000,
    limit: 30,
  },
  // Bot controls: ~10 requests per minute.
  bot: {
    name: DISCOVERY_THROTTLER_NAMES.BOT,
    ttl: 60_000,
    limit: 10,
  },
  // Expensive aggregates: ~20 requests per minute.
  expensive: {
    name: DISCOVERY_THROTTLER_NAMES.EXPENSIVE,
    ttl: 60_000,
    limit: 20,
  },
};

function positiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

/**
 * Resolves the discovery throttler profiles from configuration, falling back
 * to safe defaults when the environment does not override them.
 */
export function buildDiscoveryThrottleProfiles(
  config: ConfigService,
): DiscoveryThrottleProfiles {
  const discovery = config.get('rateLimit.discovery') as
    | Partial<
        Record<
          'browse' | 'enumeration' | 'bot' | 'expensive',
          { windowMs?: number; max?: number }
        >
      >
    | undefined;

  const resolve = (
    key: keyof DiscoveryThrottleProfiles,
    defaults: DiscoveryThrottleProfile,
  ): DiscoveryThrottleProfile => {
    const override = discovery?.[key];
    return {
      name: defaults.name,
      ttl: positiveInt(override?.windowMs, defaults.ttl),
      limit: positiveInt(override?.max, defaults.limit),
    };
  };

  return {
    browse: resolve('browse', DEFAULT_DISCOVERY_PROFILES.browse),
    enumeration: resolve('enumeration', DEFAULT_DISCOVERY_PROFILES.enumeration),
    bot: resolve('bot', DEFAULT_DISCOVERY_PROFILES.bot),
    expensive: resolve('expensive', DEFAULT_DISCOVERY_PROFILES.expensive),
  };
}

/**
 * Builds ThrottlerModule options from AppConfig so the global rate-limiter
 * respects the per-role limits defined in the environment instead of the
 * previous hardcoded ttl=60 / limit=10 values. Closes #401.
 *
 * CAPSTONE-032 additionally registers the named public-discovery throttler
 * profiles so discovery-protection guards can reference them by name.
 */
export function buildThrottlerOptions(
  config: ConfigService,
): ThrottlerModuleOptions {
  const rl = config.get('rateLimit') as {
    enabled: boolean;
    guest: { windowMs: number; max: number };
    auth: { windowMs: number; max: number };
    premium: { windowMs: number; max: number };
    admin: { windowMs: number; max: number };
  };

  const discoveryProfiles = buildDiscoveryThrottleProfiles(config);
  const redisUrl = config.get<string>('redis.url');

  return {
    throttlers: [
      { name: 'guest', ttl: rl.guest.windowMs, limit: rl.guest.max },
      { name: 'auth', ttl: rl.auth.windowMs, limit: rl.auth.max },
      { name: 'premium', ttl: rl.premium.windowMs, limit: rl.premium.max },
      { name: 'admin', ttl: rl.admin.windowMs, limit: rl.admin.max },
      {
        name: discoveryProfiles.browse.name,
        ttl: discoveryProfiles.browse.ttl,
        limit: discoveryProfiles.browse.limit,
      },
      {
        name: discoveryProfiles.enumeration.name,
        ttl: discoveryProfiles.enumeration.ttl,
        limit: discoveryProfiles.enumeration.limit,
      },
      {
        name: discoveryProfiles.bot.name,
        ttl: discoveryProfiles.bot.ttl,
        limit: discoveryProfiles.bot.limit,
      },
      {
        name: discoveryProfiles.expensive.name,
        ttl: discoveryProfiles.expensive.ttl,
        limit: discoveryProfiles.expensive.limit,
      },
    ],
    ...(redisUrl && {
      storage: new ThrottlerStorageRedisService(redisUrl),
    }),
  };
}