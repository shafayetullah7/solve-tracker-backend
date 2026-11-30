import { Controller, Delete, Get, Param, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AccessGuard, type AuthenticatedRequest } from '../auth/access.guard.js';
import { AuthSecurityGuard } from '../auth/auth-security.guard.js';
import { learningError } from './learning.errors.js';
import { learningErrorSchema } from './schemas/learning-guides.schema.js';
import { LearningImagesService } from './learning-images.service.js';
import { LearningImageDeletionService } from './learning-image-deletion.service.js';

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides')
export class LearningImagesController {
  constructor(
    private readonly images: LearningImagesService,
    private readonly deletion: LearningImageDeletionService,
  ) {}

  @Delete(':guideId/images/:assetId')
  @ApiResponse({ status: 200, description: 'Private image deleted after all references are removed' })
  async delete(
    @Req() req: AuthenticatedRequest,
    @Param('guideId') guideId: string,
    @Param('assetId') assetId: string,
  ) {
    if (!z.uuid().safeParse(guideId).success || !z.uuid().safeParse(assetId).success)
      throw learningError(404, 'NOT_FOUND', 'Image was not found.');
    return this.deletion.deleteOwned(req.auth.user.id, guideId, assetId);
  }

  @Get(':guideId/images/:assetId')
  @ApiResponse({ status: 200, description: 'Private raster image bytes (not a public URL)' })
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('guideId') guideId: string,
    @Param('assetId') assetId: string,
    @Res() res: Response,
  ) {
    if (!z.uuid().safeParse(guideId).success || !z.uuid().safeParse(assetId).success)
      throw learningError(404, 'NOT_FOUND', 'Image was not found.');
    const { bytes, mimeType } = await this.images.readOwned(req.auth.user.id, guideId, assetId);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(bytes.byteLength));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.send(bytes);
  }
}
