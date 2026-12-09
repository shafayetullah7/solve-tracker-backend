import { Module } from '@nestjs/common';
import { LearningAttemptRateLimitGuard } from './progress/learning-attempt-rate-limit.guard.js';
import { LearningAttemptRateLimiter } from './progress/learning-attempt-rate-limiter.js';
import { LearningImportRateLimitGuard } from './portability/learning-import-rate-limit.guard.js';
import { LearningImportRateLimiter } from './portability/learning-import-rate-limiter.js';

@Module({
  providers: [
    LearningImportRateLimiter,
    LearningAttemptRateLimiter,
    LearningImportRateLimitGuard,
    LearningAttemptRateLimitGuard,
  ],
  exports: [
    LearningImportRateLimiter,
    LearningAttemptRateLimiter,
    LearningImportRateLimitGuard,
    LearningAttemptRateLimitGuard,
  ],
})
export class LearningRateLimitModule {}