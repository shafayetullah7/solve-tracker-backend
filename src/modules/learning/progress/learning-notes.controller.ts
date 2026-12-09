import { Body, Controller, Delete, Get, Param, Put, Req, UseGuards } from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { AccessGuard, type AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { learningErrorSchema } from '../schemas/learning-guides.schema.js';
import {
  learningNoteSchema, saveLearningNoteSchema, deleteLearningNoteSchema,
  deletedLearningNoteSchema, type SaveLearningNoteInput,
} from '../schemas/learning-notes.schema.js';
import { LearningNotesService } from './learning-notes.service.js';

@ApiTags('Learning')
@ApiResponse({ status: '4XX', standardSchema: learningErrorSchema })
@UseGuards(AuthSecurityGuard, AccessGuard)
@Controller('learning/guides/:guideId/nodes/:nodeId/notes')
export class LearningNotesController {
  constructor(private readonly notes: LearningNotesService) {}

  @Get()
  @ApiResponse({ status: 200, standardSchema: learningNoteSchema })
  read(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('nodeId') nodeId: string) {
    return this.notes.read(req.auth.user.id, guideId, nodeId);
  }

  @Put()
  @ApiResponse({ status: 200, standardSchema: learningNoteSchema })
  save(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('nodeId') nodeId: string, @Body({ schema: saveLearningNoteSchema }) body: SaveLearningNoteInput) {
    return this.notes.save(req.auth.user.id, guideId, nodeId, body);
  }

  @Delete()
  @ApiResponse({ status: 200, standardSchema: deletedLearningNoteSchema })
  delete(@Req() req: AuthenticatedRequest, @Param('guideId') guideId: string,
    @Param('nodeId') nodeId: string,
    @Body({ schema: deleteLearningNoteSchema }) body: { expectedRevision: string }) {
    return this.notes.delete(req.auth.user.id, guideId, nodeId, body.expectedRevision);
  }
}
