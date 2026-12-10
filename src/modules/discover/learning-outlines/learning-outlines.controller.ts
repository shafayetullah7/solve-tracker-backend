import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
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
import { DiscoverPublicRateLimitGuard } from '../rate-limits/discover-public-rate-limit.guard.js';
import {
  learningOutlineCatalogSchema,
  learningOutlineDetailSchema,
  learningOutlineEditorSchema,
  publishLearningOutlineSchema,
  type PublishLearningOutline,
} from '../schemas/learning-outlines.schema.js';
import {
  practiceListQuerySchema,
  type PracticeListQuery,
} from '../schemas/practice-lists.schema.js';
import { LearningOutlinesService } from './learning-outlines.service.js';

@ApiTags('Learning outlines')
@Controller('public/learning-outlines')
@UseGuards(DiscoverPublicRateLimitGuard)
export class PublicLearningOutlinesController {
  constructor(private readonly outlines: LearningOutlinesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: learningOutlineCatalogSchema })
  catalog(
    @Query({ schema: practiceListQuerySchema }) query: PracticeListQuery,
  ) {
    return this.outlines.catalog(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: learningOutlineDetailSchema })
  detail(@Param('id', { schema: z.uuid() }) id: string) {
    return this.outlines.detail(id);
  }
}

@ApiTags('Learning outlines')
@Controller('learning/guides/:id/outline-publication')
@UseGuards(AuthSecurityGuard, AccessGuard, DiscoverReadRateLimitGuard)
export class LearningOutlinePublicationController {
  constructor(private readonly outlines: LearningOutlinesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: learningOutlineEditorSchema })
  editor(
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.outlines.editor(id, req.auth.user.id);
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({
    status: 200,
    standardSchema: z.strictObject({ id: z.uuid() }),
  })
  publish(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: publishLearningOutlineSchema })
    input: PublishLearningOutline,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.outlines.publish(id, req.auth.user.id, input);
  }

  @Delete()
  @HttpCode(204)
  @ApiResponse({ status: 204 })
  async unpublish(
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    await this.outlines.unpublish(id, req.auth.user.id);
  }
}
