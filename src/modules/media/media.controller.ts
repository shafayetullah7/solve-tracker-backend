import {
  Controller,
  Get,
  Param,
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
import { AccessGuard, type AuthenticatedRequest } from '../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../auth/http/auth-security.guard.js';
import { AVATAR_MAX_BYTES } from './avatar-upload-limits.js';
import { MediaService } from './services/media.service.js';
import {
  errorSchema,
  mediaUploadResponseSchema,
  mediaLookupResponseSchema,
} from './schemas/media.schema.js';

@ApiTags('Media')
@ApiResponse({ status: '4XX', standardSchema: errorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get(':mediaId')
  @ApiResponse({ status: 200, standardSchema: mediaLookupResponseSchema })
  resolveOwned(
    @Req() req: AuthenticatedRequest,
    @Param('mediaId') mediaId: string,
  ) {
    return this.media.resolveOwnedImage(req.auth.user.id, mediaId);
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