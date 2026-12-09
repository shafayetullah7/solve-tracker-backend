import { Controller, Get, Param, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AccessGuard, type AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { learningError } from '../learning.errors.js';
import { learningErrorSchema } from '../schemas/learning-guides.schema.js';
import { LearningImagesService } from './learning-images.service.js';

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides')
export class LearningImagesController {
  constructor(private readonly images: LearningImagesService) {}

  // Shared Cloudinary image URLs are public. Guide ownership is checked before
  // redirecting, but knowing the final URL also permits direct access.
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
    // Cross-origin <img> requests cannot send the host-only session cookie, and a
    // manual redirect hides Location. Browsers ask for JSON and then load the URL.
    const rawAccept = req.get?.('accept') ?? req.headers?.accept;
    const accept = Array.isArray(rawAccept) ? rawAccept.join(',') : rawAccept ?? '';
    if (accept.includes('application/json')) {
      res.status(200).json({ url });
      return;
    }
    res.redirect(302, url);
  }
}
