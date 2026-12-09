import { Body, Controller, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { AccessGuard, type AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { learningErrorSchema } from '../schemas/learning-guides.schema.js';
import {
  checklistProgressSchema, setChecklistItemSchema, checklistItemUpdateReceiptSchema,
  type SetChecklistItemInput,
} from '../schemas/learning-checklist-progress.schema.js';
import { LearningChecklistProgressService } from './learning-checklist-progress.service.js';

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides/:guideId/nodes/:nodeId/checklist')
export class LearningChecklistProgressController {
  constructor(private readonly checklist: LearningChecklistProgressService) {}

  @Get()
  @ApiResponse({ status: 200, standardSchema: checklistProgressSchema })
  read(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('nodeId') nodeId: string) {
    return this.checklist.read(req.auth.user.id, guideId, nodeId);
  }

  @Put('items')
  @ApiResponse({ status: 200, standardSchema: checklistItemUpdateReceiptSchema })
  update(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('nodeId') nodeId: string,
    @Body({ schema: setChecklistItemSchema }) body: SetChecklistItemInput) {
    return this.checklist.update(req.auth.user.id, guideId, nodeId, body);
  }
}
