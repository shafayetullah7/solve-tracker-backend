import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ClientWindowLimiter } from '../../../common/rate-limits/client-window-limiter.js';
import { authError } from '../../auth/auth.errors.js';

/** A lesson view costs a few requests (lesson plus its images). */
const PUBLIC_LEARNING_READS_PER_MIN = 240;

@Injectable()
export class PublicLearningReadLimiter extends ClientWindowLimiter {
  constructor() {
    super('public_learning', PUBLIC_LEARNING_READS_PER_MIN);
  }
}

@Injectable()
export class PublicLearningRateLimitGuard implements CanActivate {
  constructor(private readonly limiter: PublicLearningReadLimiter) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const retry = this.limiter.check(req.ip ?? req.socket.remoteAddress ?? 'unknown');
    if (!retry) return true;
    res.setHeader('Retry-After', String(retry));
    throw authError(429, 'RATE_LIMITED', 'Too many requests. Please try again shortly.', { retryAfter: retry });
  }
}
