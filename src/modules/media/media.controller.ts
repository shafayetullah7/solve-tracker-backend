import {
  Controller,
  NotFoundException,
  HttpCode,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiResponse, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { AccessGuard, type AuthenticatedRequest } from '../auth/access.guard.js';
import { AuthSecurityGuard } from '../auth/auth-security.guard.js';
import { AVATAR_MAX_BYTES } from './avatar-upload-limits.js';
import { LEARNING_IMAGE_MAX_BYTES } from '../learning/learning-image-policy.js';
import { MediaService } from './media.service.js';
import {
  errorSchema,
  mediaUploadResponseSchema,
  privateMediaUploadResponseSchema,
} from './schemas/media.schema.js';

@ApiTags('Media')
@ApiResponse({ status: '4XX', standardSchema: errorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** The new private upload API remains opt-in until migrations and native
   * image decode checks have been completed on a disposable test database.
   * Never enable the legacy guide-local filesystem upload endpoint.
   */
  @Post('private')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({ status: 201, standardSchema: privateMediaUploadResponseSchema })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: LEARNING_IMAGE_MAX_BYTES, files: 1, fields: 0, parts: 1 },
    }),
  )
  uploadPrivate(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (process.env.PRIVATE_MEDIA_UPLOAD_ENABLED !== 'true')
      throw new NotFoundException('Private media upload is unavailable.');
    return this.media.uploadAuthenticatedImage(req.auth.user.id, file);
  }

  @Post()
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 201, standardSchema: mediaUploadResponseSchema })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
    }),
  )
  upload(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.media.uploadUserImage(req.auth.user.id, file);
  }
}