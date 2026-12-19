import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Course, CourseDocument } from '../admin-course/schemas/course.schema';
import { SearchCoursesDto } from './dto/search-courses.dto';

export const DISCOVERY_DEFAULT_PAGE_SIZE = 20;
export const DISCOVERY_MAX_PAGE_SIZE = 50;

export interface DiscoveryPage<T> {
  items: T[];
  pageInfo: {
    nextCursor: string | null;
    hasNextPage: boolean;
    limit: number;
  };
}

export interface DiscoveryCacheEntry<T> {
  etag: string;
  value: T;
  expiresAt: number;
}

export interface DiscoveryCache {
  get<T>(key: string): Promise<DiscoveryCacheEntry<T> | undefined>;
  set<T>(key: string, entry: DiscoveryCacheEntry<T>): Promise<void>;
}

export const DISCOVERY_CACHE = Symbol('DISCOVERY_CACHE');

const DISCOVERY_CACHE_TTL_MS = 60_000;

/**
 * In-memory cache used when no shared cache implementation is provided.
 * Keeps public discovery responses short-lived and ETag-friendly.
 */
export class InMemoryDiscoveryCache implements DiscoveryCache {
  private readonly store = new Map<string, DiscoveryCacheEntry<unknown>>();

  async get<T>(key: string): Promise<DiscoveryCacheEntry<T> | undefined> {
    const entry = this.store.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry as DiscoveryCacheEntry<T>;
  }

  async set<T>(key: string, entry: DiscoveryCacheEntry<T>): Promise<void> {
    this.store.set(key, entry);
  }
}

interface CursorPayload {
  v: 1;
  s: string;
  i: string;
}

function encodeCursor(sortKey: string, id: string): string {
  const payload: CursorPayload = { v: 1, s: sortKey, i: id };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as Partial<CursorPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.s !== 'string' ||
      typeof parsed.i !== 'string' ||
      !parsed.i
    ) {
      throw new Error('invalid cursor shape');
    }
    return { v: 1, s: parsed.s, i: parsed.i };
  } catch {
    throw new BadRequestException('Invalid pagination cursor');
  }
}

function clampLimit(limit?: number): number {
  if (limit === undefined || limit === null || Number.isNaN(limit)) {
    return DISCOVERY_DEFAULT_PAGE_SIZE;
  }
  const normalized = Math.floor(Number(limit));
  if (normalized < 1) {
    return 1;
  }
  return Math.min(normalized, DISCOVERY_MAX_PAGE_SIZE);
}

function computeEtag(value: unknown): string {
  const serialized = JSON.stringify(value);
  // FNV-1a 32-bit hash; sufficient for cache validation of public payloads.
  let hash = 0x811c9dc5;
  for (let i = 0; i < serialized.length; i += 1) {
    hash ^= serialized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `W/"${(hash >>> 0).toString(16)}-${serialized.length}"`;
}

@Injectable()
export class CourseDiscoveryService {
  private readonly cache: DiscoveryCache;

  constructor(
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    cache?: DiscoveryCache,
  ) {
    this.cache = cache ?? new InMemoryDiscoveryCache();
  }

  /**
   * Search and filter courses using opaque cursor pagination.
   */
  async search(dto: SearchCoursesDto): Promise<DiscoveryPage<ReturnType<CourseDiscoveryService['sanitizeCourse']>>> {
    const limit = clampLimit(dto.limit);
    const query: Record<string, unknown> = {
      status: 'published',
      deletedAt: null,
    };

    // Text search
    if (dto.query) {
      query.$text = { $search: dto.query };
    }

    // Category filter
    if (dto.category) {
      query.category = dto.category;
    }

    // Level filter
    if (dto.level) {
      query.level = dto.level;
    }

    // Tags filter
    if (dto.tags && dto.tags.length > 0) {
      query.tags = { $in: dto.tags };
    }

    // Price range filter
    if (dto.minPrice !== undefined || dto.maxPrice !== undefined) {
      query.price = {};
      if (dto.minPrice !== undefined) {
        (query.price as Record<string, number>).$gte = dto.minPrice;
      }
      if (dto.maxPrice !== undefined) {
        (query.price as Record<string, number>).$lte = dto.maxPrice;
      }
    }

    // Rating filter
    if (dto.minRating !== undefined) {
      query.averageRating = { $gte: dto.minRating };
    }

    const cursor = dto.cursor ? decodeCursor(dto.cursor) : undefined;
    if (cursor) {
      query._id = { $gt: cursor.i };
    }

    const cacheKey = this.buildCacheKey('search', {
      ...query,
      limit,
      cursor: cursor?.i ?? null,
    });

    return this.withCache(cacheKey, async () => {
      const docs = await this.courseModel
        .find(query)
        .sort({ _id: 1 })
        .limit(limit + 1)
        .exec();

      const hasNextPage = docs.length > limit;
      const pageDocs = hasNextPage ? docs.slice(0, limit) : docs;
      const items = pageDocs.map((c) => this.sanitizeCourse(c));
      const last = pageDocs[pageDocs.length - 1];
      const nextCursor =
        hasNextPage && last ? encodeCursor(String(last.id), String(last.id)) : null;

      return {
        items,
        pageInfo: {
          nextCursor,
          hasNextPage,
          limit,
        },
      };
    });
  }

  /**
   * Get featured courses (high rating, popular)
   */
  async getFeatured(limit: number = 10): Promise<DiscoveryPage<ReturnType<CourseDiscoveryService['sanitizeCourse']>>> {
    const bounded = clampLimit(limit);
    const cacheKey = this.buildCacheKey('featured', { limit: bounded });

    return this.withCache(cacheKey, async () => {
      const docs = await this.courseModel
        .find({
          status: 'published',
          deletedAt: null,
        })
        .sort({ averageRating: -1, totalEnrollments: -1, _id: 1 })
        .limit(bounded)
        .exec();

      return {
        items: docs.map((c) => this.sanitizeCourse(c)),
        pageInfo: {
          nextCursor: null,
          hasNextPage: false,
          limit: bounded,
        },
      };
    });
  }

  /**
   * Get courses by category
   */
  async getByCategory(
    category: string,
    limit: number = 20,
  ): Promise<DiscoveryPage<ReturnType<CourseDiscoveryService['sanitizeCourse']>>> {
    const bounded = clampLimit(limit);
    const cacheKey = this.buildCacheKey('category', { category, limit: bounded });

    return this.withCache(cacheKey, async () => {
      const docs = await this.courseModel
        .find({
          category,
          status: 'published',
          deletedAt: null,
        })
        .sort({ totalEnrollments: -1, _id: 1 })
        .limit(bounded)
        .exec();

      return {
        items: docs.map((c) => this.sanitizeCourse(c)),
        pageInfo: {
          nextCursor: null,
          hasNextPage: false,
          limit: bounded,
        },
      };
    });
  }

  /**
   * Get all categories with course counts
   */
  async getCategories() {
    const cacheKey = this.buildCacheKey('categories', {});

    return this.withCache(cacheKey, async () => {
      interface CategoryAggResult {
        _id: string;
        count: number;
        avgPrice: number;
      }

      const categories = await this.courseModel.aggregate<CategoryAggResult>([
        {
          $match: {
            status: 'published',
            deletedAt: null,
          },
        },
        {
          $group: {
            _id: '$category',
            count: { $sum: 1 },
            avgPrice: { $avg: '$price' },
          },
        },
        {
          $sort: { count: -1 },
        },
      ]);

      return categories.map((c) => ({
        name: c._id,
        count: c.count,
        avgPrice: Math.round(c.avgPrice * 100) / 100,
      }));
    });
  }

  /**
   * Get a single course by ID (public view)
   */
  async findOne(id: string) {
    const cacheKey = this.buildCacheKey('course', { id });

    return this.withCache(cacheKey, async () => {
      const course = await this.courseModel
        .findOne({ _id: id, status: 'published', deletedAt: null })
        .exec();
      if (!course) {
        throw new NotFoundException('Course not found');
      }

      // Increment view count (best-effort, does not affect public projection)
      await this.courseModel
        .findByIdAndUpdate(id, {
          $inc: { viewCount: 1 },
        })
        .exec();

      return this.sanitizeCourse(course);
    });
  }

  /**
   * Get courses by tutor ID (public view)
   */
  async findByTutorPublic(
    tutorId: string,
    limit: number = 20,
  ): Promise<DiscoveryPage<ReturnType<CourseDiscoveryService['sanitizeCourse']>>> {
    const bounded = clampLimit(limit);
    const cacheKey = this.buildCacheKey('tutor', { tutorId, limit: bounded });

    return this.withCache(cacheKey, async () => {
      const docs = await this.courseModel
        .find({
          tutorId,
          status: 'published',
          deletedAt: null,
        })
        .sort({ _id: 1 })
        .limit(bounded)
        .exec();

      return {
        items: docs.map((c) => this.sanitizeCourse(c)),
        pageInfo: {
          nextCursor: null,
          hasNextPage: false,
          limit: bounded,
        },
      };
    });
  }

  private buildCacheKey(namespace: string, params: Record<string, unknown>): string {
    return `discovery:${namespace}:${JSON.stringify(params)}`;
  }

  private async withCache<T>(
    key: string,
    loader: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.cache.get<T>(key);
    if (cached) {
      return cached.value;
    }

    const value = await loader();
    const etag = computeEtag(value);
    await this.cache.set<T>(key, {
      etag,
      value,
      expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
    });
    return value;
  }

  /**
   * Safe public projection. Only fields intended for public discovery are
   * exposed; internal identifiers, moderation state, and private metadata are
   * intentionally omitted.
   */
  private sanitizeCourse(course: CourseDocument) {
    return {
      id: course.id,
      title: course.title,
      description: course.description,
      category: course.category,
      tags: course.tags,
      price: course.price,
      thumbnailUrl: course.thumbnailUrl,
      thumbnailImages: course.thumbnailImages,
      tutorId: course.tutorId,
      tutorName: course.tutorName,
      level: course.level,
      duration: course.duration,
      durationHours: course.durationHours,
      language: course.language,
      hasCertificate: course.hasCertificate,
      status: course.status,
      totalEnrollments: course.totalEnrollments,
      totalReviews: course.totalReviews,
      averageRating: course.averageRating,
      viewCount: course.viewCount,
      publishedAt: course.publishedAt,
      curriculum: (course.curriculum ?? []).map((section) => ({
        title: section.title,
        description: section.description,
        duration: section.duration,
        order: section.order,
        resourceCount: section.resources?.length || 0,
      })),
      createdAt: course.createdAt,
      updatedAt: course.updatedAt,
    };
  }
}