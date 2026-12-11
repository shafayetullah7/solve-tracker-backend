import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../database/database.module.js';
import { MediaModule } from '../../media/media.module.js';
import { PublicLearningController } from './public-learning.controller.js';
import { PublicLearningRateLimitGuard, PublicLearningReadLimiter } from './public-learning-rate-limit.guard.js';
import { PublicLearningRepository } from './public-learning.repository.js';
import { PublicLearningService } from './public-learning.service.js';

@Module({
  imports: [DatabaseModule, MediaModule],
  controllers: [PublicLearningController],
  providers: [PublicLearningService, PublicLearningRepository, PublicLearningReadLimiter, PublicLearningRateLimitGuard],
})
export class PublicLearningModule {}
