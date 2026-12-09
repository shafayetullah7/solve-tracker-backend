import { Body, Controller, Delete, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { AccessGuard, type AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { learningErrorSchema } from '../schemas/learning-guides.schema.js';
import {
  activityResponseSchema,
  activityResponseHistorySchema,
  deleteActivityResponseSchema,
  deletedActivityResponseSchema,
  saveActivityResponseSchema,
  type SaveActivityResponseInput,
} from '../schemas/learning-activity-responses.schema.js';
import { LearningActivityResponsesService } from './learning-activity-responses.service.js';

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides/:guideId/activities/:blockId/response')
export class LearningActivityResponsesController {
  constructor(private readonly responses: LearningActivityResponsesService) {}

  @Get()
  @ApiResponse({ status: 200, standardSchema: activityResponseSchema })
  read(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('blockId') blockId: string) {
    return this.responses.read(req.auth.user.id, guideId, blockId);
  }

  @Get('history')
  @ApiResponse({ status: 200, standardSchema: activityResponseHistorySchema })
  history(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('blockId') blockId: string) {
    return this.responses.history(req.auth.user.id, guideId, blockId);
  }

  @Delete()
  @ApiResponse({ status: 200, standardSchema: deletedActivityResponseSchema })
  delete(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('blockId') blockId: string,
    @Body({ schema: deleteActivityResponseSchema })
    body: { expectedRevision: string }) {
    return this.responses.delete(req.auth.user.id, guideId, blockId, body.expectedRevision);
  }

  @Put()
  @ApiResponse({ status: 200, standardSchema: activityResponseSchema })
  save(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('blockId') blockId: string,
    @Body({ schema: saveActivityResponseSchema }) input: SaveActivityResponseInput) {
    return this.responses.save(req.auth.user.id, guideId, blockId, input);
  }
}
