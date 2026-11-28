import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import type { ProjectDto } from '@jarvis/shared';
import { Auth, type AuthCtx } from '../auth/auth.types';
import { uuid } from '../common/http';
import { ProjectsService } from './projects.service';

/** 사업 카드(2026-11-29). 화면에서 바로 하는 일: 기록 더하기·지우기, 이름·항목·상태 고치기. AI 는 계획 → 승인으로 같은 서비스를 부른다. */
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(@Auth() ctx: AuthCtx): Promise<ProjectDto[]> {
    return this.projects.list(ctx.user.id);
  }

  @Post()
  create(@Auth() ctx: AuthCtx, @Body() body: any): Promise<{ id: string }> {
    return this.projects.create(ctx.user.id, body ?? {});
  }

  @Patch(':id')
  async update(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any): Promise<{ ok: true }> {
    await this.projects.update(ctx.user.id, uuid(id), body ?? {});
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ ok: true }> {
    await this.projects.remove(ctx.user.id, uuid(id));
    return { ok: true };
  }

  @Post(':id/logs')
  addLog(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any): Promise<{ id: string }> {
    return this.projects.addLog(ctx.user.id, uuid(id), body ?? {});
  }

  @Delete('logs/:logId')
  async removeLog(@Auth() ctx: AuthCtx, @Param('logId') logId: string): Promise<{ ok: true }> {
    await this.projects.removeLog(ctx.user.id, uuid(logId));
    return { ok: true };
  }
}
