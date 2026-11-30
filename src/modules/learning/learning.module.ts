import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { MediaModule } from '../media/media.module.js';
import { LearningImagesController } from './learning-images.controller.js';
import { LearningImageUploadsController } from './learning-image-uploads.controller.js';
import { LearningImageUploadGuard } from './learning-image-upload.guard.js';
import { LEARNING_IMAGE_DECODER, DisabledLearningImageDecoder } from './learning-image-decoder.js';
import { SharpLearningImageDecoder } from './learning-sharp-image-decoder.js';
import { LearningImageIngestionService } from './learning-image-ingestion.service.js';
import { LearningImagesService } from './learning-images.service.js';
import { LearningImageDeletionService } from './learning-image-deletion.service.js';
import { LearningImageReconciliationService } from './learning-image-reconciliation.service.js';
import { LearningAbandonedImageService } from './learning-abandoned-image.service.js';
import { LearningImageCleanupOutboxService } from './learning-image-cleanup-outbox.service.js';
import { LearningPrivateImageStore } from './learning-private-image-store.js';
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
  controllers: [LearningGuidesController, LearningPortabilityController, LearningActivityResponsesController, LearningImagesController, LearningImageUploadsController],
  providers: [
    LearningActivityResponsesService,
    LearningImagesService,
    LearningImageDeletionService,
    LearningImageReconciliationService,
    LearningAbandonedImageService,
    LearningImageCleanupOutboxService,
    LearningImageIngestionService,
    LearningImageUploadGuard,
    {
      provide: LEARNING_IMAGE_DECODER,
      useFactory: () => {
        // Explicit opt-in only. The Sharp dependency and native binaries must
        // be pinned and installed before this setting is enabled.
        if (process.env.LEARNING_IMAGE_DECODER === 'sharp') {
          SharpLearningImageDecoder.assertAvailable();
          return new SharpLearningImageDecoder();
        }
        return new DisabledLearningImageDecoder();
      },
    },
    LearningPrivateImageStore,
    LearningGuidesRepository,
    LearningGuidesService,
    LearningGuideMutationsRepository,
    LearningPortabilityService,
    LearningGatedCompletionService,
  ],
})
export class LearningModule {}
