import {
  Controller,
  Get,
  Header,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AccessGuard,
  type AuthenticatedRequest,
} from '../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../auth/http/auth-security.guard.js';
import { DiscoverReadRateLimitGuard } from './rate-limits/discover-bucket-rate-limit.guard.js';
import { DiscoverCopyRateLimitGuard } from './rate-limits/discover-copy-rate-limit.guard.js';
import { DiscoverPublicRateLimitGuard } from './rate-limits/discover-public-rate-limit.guard.js';
import { copyTopicResponseSchema } from './schemas/compare.schema.js';
import {
  starterCatalogSchema,
  starterListDetailSchema,
  starterListLibrarySchema,
  starterListSlugSchema,
} from './schemas/starter-catalog.schema.js';
import { StarterCatalogService } from './services/starter-catalog.service.js';

@ApiTags('Discover')
@UseGuards(DiscoverPublicRateLimitGuard)
@Controller('public/discover/lists')
export class PublicStarterCatalogController {
  constructor(private readonly starterLists: StarterCatalogService) {}

  @Get()
  @ApiResponse({ status: 200, standardSchema: starterCatalogSchema })
  catalog() {
    return this.starterLists.catalog();
  }

  @Get(':slug')
  @ApiResponse({ status: 200, standardSchema: starterListDetailSchema })
  detail(@Param('slug', { schema: starterListSlugSchema }) slug: string) {
    return this.starterLists.detail(slug);
  }
}

@ApiTags('Discover')
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('discover/starter-lists')
export class StarterListActionsController {
  constructor(private readonly starterLists: StarterCatalogService) {}

  @Get(':slug/library')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(DiscoverReadRateLimitGuard)
  @ApiResponse({ status: 200, standardSchema: starterListLibrarySchema })
  library(
    @Param('slug', { schema: starterListSlugSchema }) slug: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.starterLists.library(slug, req.auth.user.id);
  }

  @Post(':slug/copy')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(DiscoverCopyRateLimitGuard)
  @ApiResponse({ status: 201, standardSchema: copyTopicResponseSchema })
  copy(
    @Param('slug', { schema: starterListSlugSchema }) slug: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.starterLists.copy(slug, req.auth.user.id);
  }
}
