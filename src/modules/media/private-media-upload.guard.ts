import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';

/**
 * Reject private media uploads BEFORE Multer buffers the request.
 * Only operators that completed schema, native and provider validation may
 * enable this independent gate. The legacy learning filesystem route stays
 * permanently disabled.
 */
@Injectable()
export class PrivateMediaUploadGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean {
    if (process.env.PRIVATE_MEDIA_UPLOAD_ENABLED !== 'true')
      throw new NotFoundException('Private media upload is unavailable.');
    return true;
  }
}
