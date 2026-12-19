import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/enums/role.enum';
import { Public } from '../../common/decorators/public.decorator';
import { AuditActor } from '../../common/audit/audit-context';
import type { AuditContext } from '../../common/audit/audit-context';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { SkillTaxonomyService } from '../services/skill-taxonomy.service';
import { CreateSkillTaxonomyDto, DeprecateSkillDto, ListSkillsQueryDto, UpdateSkillTaxonomyDto } from '../dto/skill-taxonomy.dto';

@ApiTags('Career Skills Taxonomy')
@Controller('career/skills')
export class SkillTaxonomyController {
  constructor(private readonly service: SkillTaxonomyService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List/search skills (public, stable identifiers)' })
  list(@Query() query: ListSkillsQueryDto) {
    return this.service.list(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get skill by id' })
  get(@Param('id', new ParseObjectIdPipe()) id: string) {
    return this.service.get(id);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Post()
  @ApiOperation({ summary: 'Create a skill taxonomy entry (admin)' })
  create(@Body() dto: CreateSkillTaxonomyDto, @AuditActor() audit: AuditContext) {
    return this.service.create(dto, audit);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Patch(':id')
  @ApiOperation({ summary: 'Update a skill taxonomy entry (admin, versioned)' })
  update(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: UpdateSkillTaxonomyDto,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.update(id, dto, audit);
  }

  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @Post(':id/deprecate')
  @ApiOperation({ summary: 'Deprecate a skill with reason/replacement (admin)' })
  deprecate(
    @Param('id', new ParseObjectIdPipe()) id: string,
    @Body() dto: DeprecateSkillDto,
    @AuditActor() audit: AuditContext,
  ) {
    return this.service.deprecate(id, dto, audit);
  }
}
