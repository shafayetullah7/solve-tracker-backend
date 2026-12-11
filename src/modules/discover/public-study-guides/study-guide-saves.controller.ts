import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AccessGuard, type AuthenticatedRequest } from '../../auth/http/access.guard.js';
import { AuthSecurityGuard } from '../../auth/http/auth-security.guard.js';
import { StudyGuideProgressRateLimitGuard } from '../rate-limits/discover-bucket-rate-limit.guard.js';
import {
  savedStudyGuideQuerySchema, savedStudyGuidesSchema, studyGuideProgressInputSchema,
  studyGuideSaveSchema, type StudyGuideProgressInput,
} from '../schemas/study-guide-saves.schema.js';
import { StudyGuideSavesService } from './study-guide-saves.service.js';

@ApiTags('Saved study guides')
@Controller('learning/saved-guides')
@UseGuards(AuthSecurityGuard, AccessGuard, StudyGuideProgressRateLimitGuard)
export class StudyGuideSavesController {
  constructor(private readonly saves: StudyGuideSavesService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: savedStudyGuidesSchema })
  list(@Req() req: AuthenticatedRequest, @Query({ schema: savedStudyGuideQuerySchema }) query: { after?: string }) {
    return this.saves.list(req.auth.user.id, query.after);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: studyGuideSaveSchema })
  status(@Req() req: AuthenticatedRequest, @Param('id', { schema: z.uuid() }) id: string) {
    return this.saves.status(req.auth.user.id, id);
  }

  @Put(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: studyGuideSaveSchema })
  save(@Req() req: AuthenticatedRequest, @Param('id', { schema: z.uuid() }) id: string) {
    return this.saves.save(req.auth.user.id, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 204 })
  async remove(@Req() req: AuthenticatedRequest, @Param('id', { schema: z.uuid() }) id: string) {
    await this.saves.remove(req.auth.user.id, id);
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiResponse({ status: 200, standardSchema: studyGuideSaveSchema })
  progress(
    @Req() req: AuthenticatedRequest,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: studyGuideProgressInputSchema }) input: StudyGuideProgressInput,
  ) {
    return this.saves.progress(req.auth.user.id, id, input);
  }
}
