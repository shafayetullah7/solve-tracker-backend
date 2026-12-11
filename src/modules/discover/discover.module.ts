import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProgressModule } from '../progress/progress.module.js';
import { DiscoverCountersService } from './services/discover-counters.service.js';
import { DiscoverProfileReadLimiter } from './rate-limits/discover-profile-read-limiter.js';
import { DiscoverRateLimitGuard } from './rate-limits/discover-rate-limit.guard.js';
import { DiscoverSubjectRepository } from './discover-subject.repository.js';
import { DiscoverBucketLimiter } from './rate-limits/discover-bucket-limiter.js';
import {
  DiscoverReadRateLimitGuard,
  DiscoverSearchRateLimitGuard,
  StudyGuidePublicationRateLimitGuard,
  StudyGuideProgressRateLimitGuard,
} from './rate-limits/discover-bucket-rate-limit.guard.js';
import { DiscoverController } from './discover.controller.js';
import { DiscoverRepository } from './discover.repository.js';
import { DiscoverService } from './services/discover.service.js';
import { TopicDiscoverService } from './topics/topic-discover.service.js';
import { TopicMaterialRepository } from './topics/topic-material.repository.js';
import { CompareService } from './compare/compare.service.js';
import { PeopleCopyService } from './people/people-copy.service.js';
import { DiscoverCopyLimiter } from './rate-limits/discover-copy-limiter.js';
import { DiscoverCopyRateLimitGuard } from './rate-limits/discover-copy-rate-limit.guard.js';
import { PeopleController } from './people/people.controller.js';
import { PeopleRepository } from './people/people.repository.js';
import { PeopleService } from './people/people.service.js';
import { FollowsModule } from '../follows/follows.module.js';
import { DiscoverSafetyModule } from '../discover-safety/discover-safety.module.js';
import { PublicPeopleController } from './people/public-people.controller.js';
import { DiscoverPublicReadLimiter } from './rate-limits/discover-public-read-limiter.js';
import { DiscoverPublicRateLimitGuard } from './rate-limits/discover-public-rate-limit.guard.js';

import {
  PublicStarterCatalogController,
  StarterListActionsController,
} from './starter-catalog.controller.js';
import { StarterCatalogService } from './services/starter-catalog.service.js';

import {
  PracticeListActionsController,
  PracticePublicationController,
  PublicPracticeListsController,
} from './practice-lists/practice-lists.controller.js';
import { PracticeListsService } from './practice-lists/practice-lists.service.js';

import {
  PublicLearningOutlinesController,
  LearningOutlinePublicationController,
} from './learning-outlines/learning-outlines.controller.js';
import { LearningOutlinesService } from './learning-outlines/learning-outlines.service.js';

import { PublicStudyGuidesController, StudyGuidePublicationController } from './public-study-guides/study-guide-publications.controller.js';
import { StudyGuidePublicationsService } from './public-study-guides/study-guide-publications.service.js';

import { StudyGuideSavesController } from './public-study-guides/study-guide-saves.controller.js';
import { StudyGuideSavesService } from './public-study-guides/study-guide-saves.service.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    ProgressModule,
    MediaModule,
    FollowsModule,
    DiscoverSafetyModule,
  ],
  controllers: [
    PublicPeopleController,
    PeopleController,
    DiscoverController,
    PublicStarterCatalogController,
    StarterListActionsController,
    PublicPracticeListsController,
    PracticeListActionsController,
    PracticePublicationController,
    PublicLearningOutlinesController,
    LearningOutlinePublicationController,
    PublicStudyGuidesController,
    StudyGuidePublicationController,
    StudyGuideSavesController,
  ],
  providers: [
    PeopleService,
    StarterCatalogService,
    PracticeListsService,
    LearningOutlinesService,
    StudyGuidePublicationsService,
    StudyGuideSavesService,
    PeopleRepository,
    DiscoverService,
    TopicDiscoverService,
    TopicMaterialRepository,
    CompareService,
    PeopleCopyService,
    DiscoverCopyLimiter,
    DiscoverCopyRateLimitGuard,
    DiscoverRepository,
    DiscoverSubjectRepository,
    DiscoverCountersService,
    DiscoverProfileReadLimiter,
    DiscoverRateLimitGuard,
    DiscoverBucketLimiter,
    DiscoverSearchRateLimitGuard,
  StudyGuidePublicationRateLimitGuard,
  StudyGuideProgressRateLimitGuard,
    DiscoverReadRateLimitGuard,
    DiscoverPublicReadLimiter,
    DiscoverPublicRateLimitGuard,
  ],
  exports: [DiscoverCountersService],
})
export class DiscoverModule {}
