import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { learningError } from '../learning.errors.js';
import { LearningAttemptRateLimiter } from './learning-attempt-rate-limiter.js';

@Injectable()
export class LearningAttemptRateLimitGuard implements CanActivate {
  constructor(private readonly limiter: LearningAttemptRateLimiter) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const retry = this.limiter.check(req.auth.user.id);
    if (!retry) return true;
    res.setHeader('Retry-After', String(retry));
    throw learningError(429, 'RATE_LIMITED', 'Too many attempt requests. Please try later.');
  }
}