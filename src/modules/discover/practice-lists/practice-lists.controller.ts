import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  AccessGuard,
  type AuthenticatedRequest,
} from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { DiscoverReadRateLimitGuard } from '../rate-limits/discover-bucket-rate-limit.guard.js';
import { DiscoverCopyRateLimitGuard } from '../rate-limits/discover-copy-rate-limit.guard.js';
import { DiscoverPublicRateLimitGuard } from '../rate-limits/discover-public-rate-limit.guard.js';
import { copyTopicResponseSchema } from '../schemas/compare.schema.js';
import { starterListLibrarySchema } from '../schemas/starter-catalog.schema.js';
import {
  copyPracticeListSchema,
  practiceListCatalogSchema,
  practiceListDetailSchema,
  practiceListIdSchema,
  practiceListPreviewSchema,
  practiceListQuerySchema,
  publishPracticeListSchema,
  type PracticeListQuery,
  type PublishPracticeList,
} from '../schemas/practice-lists.schema.js';
import { PracticeListsService } from './practice-lists.service.js';

@ApiTags('Practice lists')
@Controller('public/practice-lists')
@UseGuards(DiscoverPublicRateLimitGuard)
export class PublicPracticeListsController {
  constructor(private readonly lists: PracticeListsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: practiceListCatalogSchema })
  catalog(
    @Query({ schema: practiceListQuerySchema }) query: PracticeListQuery,
  ) {
    return this.lists.catalog(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: practiceListDetailSchema })
  detail(@Param('id', { schema: practiceListIdSchema }) id: string) {
    return this.lists.detail(id);
  }
}

@ApiTags('Practice lists')
@Controller('practice-lists')
@UseGuards(AuthSecurityGuard, AccessGuard, DiscoverReadRateLimitGuard)
export class PracticeListActionsController {
  constructor(private readonly lists: PracticeListsService) {}

  @Get(':id/library')
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: starterListLibrarySchema })
  library(
    @Param('id', { schema: practiceListIdSchema }) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.lists.library(id, req.auth.user.id);
  }

  @Post(':id/copy')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(DiscoverCopyRateLimitGuard)
  @ApiResponse({ status: 201, standardSchema: copyTopicResponseSchema })
  copy(
    @Param('id', { schema: practiceListIdSchema }) id: string,
    @Body({ schema: copyPracticeListSchema }) input: { revision: string },
    @Req() req: AuthenticatedRequest,
  ) {
    return this.lists.copy(id, req.auth.user.id, input.revision);
  }
}

@ApiTags('Practice lists')
@Controller('topics/:id/practice-publication')
@UseGuards(AuthSecurityGuard, AccessGuard, DiscoverReadRateLimitGuard)
export class PracticePublicationController {
  constructor(private readonly lists: PracticeListsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: practiceListPreviewSchema })
  preview(
    @Param('id', { schema: practiceListIdSchema }) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.lists.preview(id, req.auth.user.id);
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({
    status: 200,
    standardSchema: z.strictObject({ id: z.uuid() }),
  })
  publish(
    @Param('id', { schema: practiceListIdSchema }) id: string,
    @Body({ schema: publishPracticeListSchema }) input: PublishPracticeList,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.lists.publish(id, req.auth.user.id, input);
  }

  @Delete()
  @HttpCode(204)
  @ApiResponse({ status: 204 })
  async unpublish(
    @Param('id', { schema: practiceListIdSchema }) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.lists.unpublish(id, req.auth.user.id);
  }
}
