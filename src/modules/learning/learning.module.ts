import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { MediaModule } from '../media/media.module.js';
import { LearningImagesController } from './learning-images.controller.js';
import { LearningImagesService } from './learning-images.service.js';
import { LearningChecklistProgressController } from './learning-checklist-progress.controller.js';
import { LearningChecklistProgressService } from './learning-checklist-progress.service.js';
import { LearningNotesController } from './learning-notes.controller.js';
import { LearningNotesService } from './learning-notes.service.js';
import { LearningActivityResponsesController } from './learning-activity-responses.controller.js';
import { LearningActivityResponsesService } from './learning-activity-responses.service.js';
import { LearningGuidesController } from './learning-guides.controller.js';
import { LearningGuidesRepository } from './learning-guides.repository.js';
import { LearningGuideMutationsRepository } from './learning-guide-mutations.repository.js';
import { LearningGuidesService } from './learning-guides.service.js';
import { LearningPortabilityController } from './learning-portability.controller.js';
import { LearningPortabilityService } from './learning-portability.service.js';
import { LearningGatedCompletionService } from './learning-gated-completion.service.js';
import { LearningRateLimitModule } from './learning-rate-limit.module.js';

@Module({
  imports: [DatabaseModule, AuthModule, AssessmentsModule, ProblemsModule, MediaModule, LearningRateLimitModule],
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
