import {
  BadGatewayException, Body, Controller, Delete, Get, Header, HttpCode,
  Param, Post, Put, Query, Req, StreamableFile, UseGuards,
} from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AccessGuard, type AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { AVATAR_ALLOWED_MIME_TYPES, AVATAR_MAX_BYTES } from '../../media/avatar-upload-limits.js';
import { MediaService } from '../../media/services/media.service.js';
import { mimeMatchesBuffer } from '../../media/utils/image-sniff.js';
import { StudyGuidePublicationRateLimitGuard } from '../rate-limits/discover-bucket-rate-limit.guard.js';
import { DiscoverPublicRateLimitGuard } from '../rate-limits/discover-public-rate-limit.guard.js';
import {
  publicStudyGuideCatalogSchema, publicStudyGuideSchema, studyGuideLessonSchema, studyGuidePreviewInputSchema, studyGuidePreviewSchema,
  studyGuidePublicationEditorSchema, studyGuidePublicationStatusSchema, studyGuidePublishInputSchema,
  type StudyGuidePreviewInput, type StudyGuidePublishInput,
} from '../schemas/public-study-guides.schema.js';
import { practiceListQuerySchema, type PracticeListQuery } from '../schemas/practice-lists.schema.js';
import { StudyGuidePublicationsService } from './study-guide-publications.service.js';

@ApiTags('Public study guides')
@Controller('public/study-guides')
@UseGuards(DiscoverPublicRateLimitGuard)
export class PublicStudyGuidesController {
  constructor(
    private readonly publications: StudyGuidePublicationsService,
    private readonly media: MediaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: publicStudyGuideCatalogSchema })
  catalog(@Query({ schema: practiceListQuerySchema }) query: PracticeListQuery) {
    return this.publications.catalog(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: publicStudyGuideSchema })
  detail(@Param('id', { schema: z.uuid() }) id: string) {
    return this.publications.detail(id);
  }

  @Get(':id/lessons/:lessonId')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, standardSchema: studyGuideLessonSchema })
  lesson(
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('lessonId', { schema: z.uuid() }) lessonId: string,
  ) {
    return this.publications.lesson(id, lessonId);
  }

  @Get(':id/images/:blockId')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiResponse({ status: 200, description: 'Published lesson image' })
  async image(
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('blockId', { schema: z.uuid() }) blockId: string,
  ) {
    const image = await this.publications.image(id, blockId);
    try {
      const response = await fetch(this.media.deliveryUrl(image.publicId, image.extension), {
        redirect: 'error', signal: AbortSignal.timeout(8_000),
      });
      const type = response.headers.get('content-type') ?? '';
      const length = Number(response.headers.get('content-length'));
      if (!response.ok || !response.body || !AVATAR_ALLOWED_MIME_TYPES.has(type) || length > AVATAR_MAX_BYTES) {
        await response.body?.cancel();
        throw new BadGatewayException('Lesson image is temporarily unavailable.');
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > AVATAR_MAX_BYTES) throw new BadGatewayException('Lesson image is temporarily unavailable.');
        chunks.push(Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks, bytes);
      if (!mimeMatchesBuffer(type, buffer)) throw new BadGatewayException('Lesson image is temporarily unavailable.');
      return new StreamableFile(buffer, { type });
    } catch {
      throw new BadGatewayException('Lesson image is temporarily unavailable.');
    }
  }
}

@ApiTags('Public study guides')
@Controller('learning/guides/:id/publication')
@UseGuards(AuthSecurityGuard, AccessGuard, StudyGuidePublicationRateLimitGuard)
export class StudyGuidePublicationController {
  constructor(private readonly publications: StudyGuidePublicationsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: studyGuidePublicationEditorSchema })
  editor(@Param('id', { schema: z.uuid() }) id: string, @Req() req: AuthenticatedRequest) {
    return this.publications.editor(id, req.auth.user.id);
  }

  @Post('preview')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(200)
  @ApiResponse({ status: 200, standardSchema: studyGuidePreviewSchema })
  preview(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: studyGuidePreviewInputSchema }) input: StudyGuidePreviewInput,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.publications.preview(id, req.auth.user.id, input);
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: studyGuidePublicationStatusSchema })
  publish(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: studyGuidePublishInputSchema }) input: StudyGuidePublishInput,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.publications.publish(id, req.auth.user.id, input);
  }

  @Delete()
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(204)
  @ApiResponse({ status: 204 })
  async unpublish(@Param('id', { schema: z.uuid() }) id: string, @Req() req: AuthenticatedRequest) {
    await this.publications.unpublish(id, req.auth.user.id);
  }
}
