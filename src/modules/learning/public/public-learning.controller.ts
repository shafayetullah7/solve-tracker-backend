import { Controller, Get, Header, Param, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { MediaService } from '../../media/services/media.service.js';
import { learningErrorSchema } from '../schemas/learning-guides.schema.js';
import {
  publicGuideCatalogQuerySchema, publicGuideCatalogSchema, publicGuideSchema, publicLessonSchema,
  type PublicGuideCatalogQuery,
} from '../schemas/public-learning.schema.js';
import { fetchLessonImage } from './public-image-proxy.js';
import { PublicLearningRateLimitGuard } from './public-learning-rate-limit.guard.js';
import { PublicLearningService } from './public-learning.service.js';

/**
 * Signed-out reads of published guides. Responses are not cached, so
 * unpublishing or a saved edit takes effect on the next request.
 */
@ApiTags('Public learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@Controller('public/learning/guides')
@UseGuards(PublicLearningRateLimitGuard)
export class PublicLearningController {
  constructor(
    private readonly learning: PublicLearningService,
    private readonly media: MediaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: publicGuideCatalogSchema })
  catalog(@Query({ schema: publicGuideCatalogQuerySchema }) query: PublicGuideCatalogQuery) {
    return this.learning.catalog(query);
  }

  @Get(':guideId')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: publicGuideSchema })
  guide(@Param('guideId', { schema: z.uuid() }) guideId: string) {
    return this.learning.guide(guideId);
  }

  @Get(':guideId/lessons/:lessonId')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: publicLessonSchema })
  lesson(
    @Param('guideId', { schema: z.uuid() }) guideId: string,
    @Param('lessonId', { schema: z.uuid() }) lessonId: string,
  ) {
    return this.learning.lesson(guideId, lessonId);
  }

  @Get(':guideId/images/:blockId')
  // Short private caching keeps lesson revisits fast; withdrawal applies within a minute.
  @Header('Cache-Control', 'private, max-age=60')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiResponse({ status: 200, description: 'Lesson image bytes' })
  async image(
    @Param('guideId', { schema: z.uuid() }) guideId: string,
    @Param('blockId', { schema: z.uuid() }) blockId: string,
  ) {
    const asset = await this.learning.image(guideId, blockId);
    const { type, buffer } = await fetchLessonImage(this.media.deliveryUrl(asset.publicId, asset.extension));
    return new StreamableFile(buffer, { type });
  }
}
