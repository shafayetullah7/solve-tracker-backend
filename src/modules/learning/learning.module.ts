import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { MediaModule } from '../media/media.module.js';
import { LearningImagesController } from './blocks/learning-images.controller.js';
import { LearningImagesService } from './blocks/learning-images.service.js';
import { LearningChecklistProgressController } from './progress/learning-checklist-progress.controller.js';
import { LearningChecklistProgressService } from './progress/learning-checklist-progress.service.js';
import { LearningNotesController } from './progress/learning-notes.controller.js';
import { LearningNotesService } from './progress/learning-notes.service.js';
import { LearningActivityResponsesController } from './progress/learning-activity-responses.controller.js';
import { LearningActivityResponsesService } from './progress/learning-activity-responses.service.js';
import { LearningGuidesController } from './guides/learning-guides.controller.js';
import { LearningGuidesRepository } from './guides/learning-guides.repository.js';
import { LearningGuideMutationsRepository } from './guides/learning-guide-mutations.repository.js';
import { LearningGuidesService } from './guides/learning-guides.service.js';
import { LearningPortabilityController } from './portability/learning-portability.controller.js';
import { LearningPortabilityService } from './portability/learning-portability.service.js';
import { LearningGatedCompletionService } from './progress/learning-gated-completion.service.js';
import { LearningRateLimitModule } from './learning-rate-limit.module.js';
import { PublicLearningModule } from './public/public-learning.module.js';

@Module({
  imports: [DatabaseModule, AuthModule, AssessmentsModule, ProblemsModule, MediaModule, LearningRateLimitModule, PublicLearningModule],
  exports: [LearningRateLimitModule],
  controllers: [LearningChecklistProgressController, LearningNotesController, LearningGuidesController, LearningPortabilityController, LearningActivityResponsesController, LearningImagesController],
  providers: [
    LearningChecklistProgressService,
    LearningNotesService,
    LearningActivityResponsesService,
    LearningImagesService,
    LearningGuidesRepository,
    LearningGuidesService,
    LearningGuideMutationsRepository,
    LearningPortabilityService,
    LearningGatedCompletionService,
  ],
})
export class LearningModule {}
