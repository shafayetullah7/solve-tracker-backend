import { Controller, Get, Param, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AccessGuard, type AuthenticatedRequest } from '../auth/access.guard.js';
import { AuthSecurityGuard } from '../auth/auth-security.guard.js';
import { learningError } from './learning.errors.js';
import { learningErrorSchema } from './schemas/learning-guides.schema.js';
import { LearningImagesService } from './learning-images.service.js';

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides')
export class LearningImagesController {
  constructor(private readonly images: LearningImagesService) {}

  // Keep the former image URL shape for callers, but resolve a shared media ID
  // rather than an obsolete filesystem asset ID. Cloudinary delivery URLs are
  // public under the existing shared-media contract; this is not a private
  // proxy, and private imagery requires a separately designed signed delivery.
  @Get(':guideId/images/:mediaId')
  @ApiResponse({ status: 302, description: 'Redirect to referenced Cloudinary image' })
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('guideId') guideId: string,
    @Param('mediaId') mediaId: string,
    @Res() res: Response,
  ) {
    if (!z.uuid().safeParse(guideId).success || !z.uuid().safeParse(mediaId).success)
      throw learningError(404, 'NOT_FOUND', 'Image was not found.');
    const url = await this.images.deliveryUrlOwned(req.auth.user.id, guideId, mediaId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.redirect(302, url);
  }
}
