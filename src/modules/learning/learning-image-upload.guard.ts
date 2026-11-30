import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/access.guard.js';
import { learningError } from './learning.errors.js';

const WINDOW_MS = 60 * 60 * 1000;
const MAX_UPLOADS_PER_HOUR = 20;
const MAX_TRACKED_USERS = 10_000;

/** Fail closed by default. Use per-user limits before multipart buffering. */
@Injectable()
export class LearningImageUploadGuard implements CanActivate {
  private readonly attempts = new Map<string, { count: number; until: number }>();

  canActivate(context: ExecutionContext): boolean {
    // Legacy guide-specific uploads write to the local filesystem and bypass
    // the shared Cloudinary-backed media contract. Keep this endpoint disabled
    // even if obsolete deployment flags are accidentally enabled. A new
    // shared-media linking flow must replace it before uploads are released.
    throw learningError(404, 'NOT_FOUND', 'Image upload is unavailable.');
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const owner = req.auth?.user?.id;
    if (!owner) throw learningError(401, 'UNAUTHORIZED', 'Authentication required.');
    const now = Date.now();
    for (const [id, value] of this.attempts) {
      if (value.until <= now) this.attempts.delete(id);
    }
    let entry = this.attempts.get(owner);
    if (!entry) {
      if (this.attempts.size >= MAX_TRACKED_USERS)
        throw learningError(429, 'RATE_LIMITED', 'Image upload capacity reached.');
      entry = { count: 0, until: now + WINDOW_MS };
      this.attempts.set(owner, entry);
    }
    if (entry.count >= MAX_UPLOADS_PER_HOUR) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.until - now) / 1000))));
      throw learningError(429, 'RATE_LIMITED', 'Too many image uploads. Try later.');
    }
    entry.count++;
    return true;
  }
}
