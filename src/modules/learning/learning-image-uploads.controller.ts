import {
  Body, Controller, Headers, HttpCode, Param, Post, Req, UploadedFile,
  UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiResponse, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { AccessGuard, type AuthenticatedRequest } from '../auth/access.guard.js';
import { AuthSecurityGuard } from '../auth/auth-security.guard.js';
import { learningError } from './learning.errors.js';
import { learningErrorSchema } from './schemas/learning-guides.schema.js';
import { LearningImageIngestionService } from './learning-image-ingestion.service.js';
import { LEARNING_IMAGE_MAX_BYTES } from './learning-image-policy.js';
import { LearningImageUploadGuard } from './learning-image-upload.guard.js';

const imageReceiptSchema = z.strictObject({
  assetId: z.uuid(),
  guideId: z.uuid(),
  mimeType: z.literal('image/webp'),
  byteSize: z.number().int().positive().max(LEARNING_IMAGE_MAX_BYTES),
  width: z.number().int().positive().max(8192),
  height: z.number().int().positive().max(8192),
  altText: z.string().min(1).max(500),
});

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides/:guideId/images')
export class LearningImageUploadsController {
  constructor(private readonly ingestion: LearningImageIngestionService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(LearningImageUploadGuard)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'altText'],
      properties: {
        file: { type: 'string', format: 'binary' },
        altText: { type: 'string', minLength: 1, maxLength: 500 },
      },
    },
  })
  @ApiResponse({ status: 201, standardSchema: imageReceiptSchema })
  @UseInterceptors(FileInterceptor('file', {
    storage: memoryStorage(),
    limits: {
      fileSize: LEARNING_IMAGE_MAX_BYTES,
      files: 1,
      fields: 1,
      parts: 2,
      fieldSize: 500,
    },
  }))
  async upload(
    @Req() req: AuthenticatedRequest,
    @Param('guideId') guideId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('altText') altText: unknown,
    @Headers('x-upload-request-id') requestId: string | undefined,
  ) {
    if (!z.uuid().safeParse(guideId).success)
      throw learningError(404, 'NOT_FOUND', 'Guide was not found.');
    if (!file?.buffer || !file.size)
      throw learningError(400, 'VALIDATION_ERROR', 'An image file is required.');
    if (!requestId || !z.uuid().safeParse(requestId).success)
      throw learningError(400, 'VALIDATION_ERROR', 'Upload request ID is required.');
    if (typeof altText !== 'string')
      throw learningError(400, 'VALIDATION_ERROR', 'Descriptive alternative text is required.');
    return this.ingestion.ingestOwned(
      req.auth.user.id, guideId, file.buffer, file.mimetype, altText, requestId,
    );
  }
}
