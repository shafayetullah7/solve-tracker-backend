import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { learningError } from './learning.errors.js';

/**
 * The legacy guide-image endpoint writes to a private local filesystem
 * instead of the shared Cloudinary-backed media table. Keep it unavailable
 * regardless of historical feature flags until the shared media reference
 * flow replaces it. Do not silently revive the old upload implementation.
 */
@Injectable()
export class LearningImageUploadGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean {
    throw learningError(404, 'NOT_FOUND', 'Image upload is unavailable.');
  }
}
