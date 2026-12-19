import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe';
import {
  Controller,
  Get,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CourseDiscoveryService } from './course-discovery.service';
import { SearchCoursesDto } from './dto/search-courses.dto';
import { Public } from '../common/decorators/public.decorator';
import { DiscoveryCursorPipe } from './pipes/discovery-cursor.pipe';
import { DiscoveryThrottleGuard } from './guards/discovery-throttle.guard';
import { BotDetectionGuard } from './guards/bot-detection.guard';
import { DiscoveryCacheService } from './discovery-cache.service';
import { PublicCourseProjection } from './projections/public-course.projection';
import { DiscoveryCursorPipe } from './pipes/discovery-cursor.pipe';
import { DiscoveryPaginationDto } from './dto/discovery-pagination.dto';

@Public()
@ApiTags('Courses (Public)')
@Controller('courses')
@UseGuards(DiscoveryThrottleGuard, BotDetectionGuard)
export class CourseDiscoveryController {
  constructor(
    private readonly courseDiscoveryService: CourseDiscoveryService,
    private readonly discoveryCacheService: DiscoveryCacheService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Search and filter courses' })
  async search(
    @Query() dto: SearchCoursesDto,
    @Query() pagination: DiscoveryPaginationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.courseDiscoveryService.search(dto, pagination);
    const body = {
      items: page.items.map((item) => PublicCourseProjection.toPublic(item)),
      nextCursor: page.nextCursor ?? null,
      pageSize: page.pageSize,
    };
    this.discoveryCacheService.applyCacheHeaders(res, body);
    return body;
  }

  @Get('featured')
  @ApiOperation({ summary: 'Get featured courses' })
  async getFeatured(
    @Query('limit') limit?: number,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const bounded = this.discoveryCacheService.boundLimit(limit, 10, 50);
    const items = await this.courseDiscoveryService.getFeatured(bounded);
    const body = items.map((item) => PublicCourseProjection.toPublic(item));
    if (res) {
      this.discoveryCacheService.applyCacheHeaders(res, body);
    }
    return body;
  }

  @Get('categories')
  @ApiOperation({ summary: 'Get all categories with course counts' })
  async getCategories(@Res({ passthrough: true }) res: Response) {
    const categories = await this.courseDiscoveryService.getCategories();
    const body = categories.map((category) =>
      PublicCourseProjection.toPublicCategory(category),
    );
    this.discoveryCacheService.applyCacheHeaders(res, body);
    return body;
  }

  @Get('category/:category')
  @ApiOperation({ summary: 'Get courses by category' })
  async getByCategory(
    @Param('category') category: string,
    @Query() pagination: DiscoveryPaginationDto,
    @Query('limit') limit: number | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const bounded = this.discoveryCacheService.boundLimit(limit, 20, 50);
    const page = await this.courseDiscoveryService.getByCategory(
      category,
      bounded,
      pagination,
    );
    const body = {
      items: page.items.map((item) => PublicCourseProjection.toPublic(item)),
      nextCursor: page.nextCursor ?? null,
      pageSize: page.pageSize,
    };
    this.discoveryCacheService.applyCacheHeaders(res, body);
    return body;
  }

  @Get('tutor/:tutorId')
  @ApiOperation({ summary: 'Get all published courses by a tutor' })
  async findByTutor(
    @Param('tutorId', new ParseObjectIdPipe()) tutorId: string,
    @Query() pagination: DiscoveryPaginationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.courseDiscoveryService.findByTutorPublic(
      tutorId,
      pagination,
    );
    const body = {
      items: page.items.map((item) => PublicCourseProjection.toPublic(item)),
      nextCursor: page.nextCursor ?? null,
      pageSize: page.pageSize,
    };
    this.discoveryCacheService.applyCacheHeaders(res, body);
    return body;
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single course by ID' })
  async findOne(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const course = await this.courseDiscoveryService.findOne(id);
    const body = PublicCourseProjection.toPublic(course);
    this.discoveryCacheService.applyCacheHeaders(res, body);
    return body;
  }
}
