import { Module } from '@nestjs/common';
import { CacheModule } from '@nestjs/cache-manager';
import { ConfigModule, ConfigService } from '@nestjs/config';

/**
 * CAPSTONE-032: Public discovery cache policy.
 *
 * Public discovery responses are cached with short, bounded TTLs and a
 * dedicated key namespace so that:
 *  - scraping/enumeration cannot be amplified by long-lived cache entries,
 *  - tenant-scoped or private payloads can never collide with public keys,
 *  - cache size stays bounded (max items) to protect memory under load.
 */
export interface DiscoveryCachePolicy {
  /** Namespace prefix applied to every public discovery cache key. */
  namespace: string;
  /** TTL (ms) for public discovery list/search responses. */
  discoveryTtlMs: number;
  /** TTL (ms) for public discovery detail responses. */
  discoveryDetailTtlMs: number;
  /** Maximum number of cached entries held in memory. */
  maxItems: number;
  /** Whether public discovery caching is enabled at all. */
  enabled: boolean;
}

export const DISCOVERY_CACHE_POLICY = Symbol('DISCOVERY_CACHE_POLICY');

const DEFAULT_CACHE_TTL_MS = 300_000;
const DEFAULT_CACHE_MAX_ITEMS = 1_000;
const DEFAULT_DISCOVERY_TTL_MS = 30_000;
const DEFAULT_DISCOVERY_DETAIL_TTL_MS = 60_000;
const DEFAULT_DISCOVERY_NAMESPACE = 'public:discovery';

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true;
  }
  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false;
  }
  return fallback;
}

function sanitizeNamespace(value: string | undefined): string {
  const fallback = DEFAULT_DISCOVERY_NAMESPACE;
  if (!value) {
    return fallback;
  }
  const trimmed = value.trim().toLowerCase();
  // Only allow safe characters so keys remain predictable and cannot be
  // used to inject separators or tenant identifiers.
  const sanitized = trimmed.replace(/[^a-z0-9:_-]/g, '');
  return sanitized.length > 0 ? sanitized : fallback;
}

export function buildDiscoveryCachePolicy(
  config: ConfigService,
): DiscoveryCachePolicy {
  const enabled = parseBoolean(
    config.get<string>('DISCOVERY_CACHE_ENABLED') ??
      process.env.DISCOVERY_CACHE_ENABLED,
    true,
  );

  const discoveryTtlMs = parsePositiveInt(
    config.get<string>('DISCOVERY_CACHE_TTL_MS') ??
      process.env.DISCOVERY_CACHE_TTL_MS,
    DEFAULT_DISCOVERY_TTL_MS,
  );

  const discoveryDetailTtlMs = parsePositiveInt(
    config.get<string>('DISCOVERY_CACHE_DETAIL_TTL_MS') ??
      process.env.DISCOVERY_CACHE_DETAIL_TTL_MS,
    DEFAULT_DISCOVERY_DETAIL_TTL_MS,
  );

  const maxItems = parsePositiveInt(
    config.get<string>('CACHE_MAX_ITEMS') ?? process.env.CACHE_MAX_ITEMS,
    DEFAULT_CACHE_MAX_ITEMS,
  );

  const namespace = sanitizeNamespace(
    config.get<string>('DISCOVERY_CACHE_NAMESPACE') ??
      process.env.DISCOVERY_CACHE_NAMESPACE,
  );

  return {
    enabled,
    namespace,
    discoveryTtlMs,
    discoveryDetailTtlMs,
    maxItems,
  };
}

@Module({
  imports: [
    CacheModule.registerAsync({
      isGlobal: true,
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const ttl = parsePositiveInt(
          config.get<string>('CACHE_TTL_MS') ?? process.env.CACHE_TTL_MS,
          DEFAULT_CACHE_TTL_MS,
        );
        const max = parsePositiveInt(
          config.get<string>('CACHE_MAX_ITEMS') ?? process.env.CACHE_MAX_ITEMS,
          DEFAULT_CACHE_MAX_ITEMS,
        );
        return { ttl, max };
      },
      inject: [ConfigService],
    }),
  ],
  providers: [
    {
      provide: DISCOVERY_CACHE_POLICY,
      useFactory: (config: ConfigService) => buildDiscoveryCachePolicy(config),
      inject: [ConfigService],
    },
  ],
  exports: [CacheModule, DISCOVERY_CACHE_POLICY],
})
export class AppCacheModule {}