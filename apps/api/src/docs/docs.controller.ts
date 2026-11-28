import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import type { DocDto } from '@jarvis/shared';
import { Auth, type AuthCtx } from '../auth/auth.types';
import { notFound, uuid } from '../common/http';
import { DocsService } from './docs.service';

/** 공문함(로그인). 직접 올리기는 두 판 공통. 자동 등록(에이전트 브라우저)은 WebhooksController 의 서명 수신. */
@Controller('docs')
export class DocsController {
  constructor(private readonly docs: DocsService) {}

  @Get()
  list(@Auth() ctx: AuthCtx): Promise<DocDto[]> {
    return this.docs.list(ctx.user.id);
  }

  @Get('files/:fileId')
  file(@Auth() ctx: AuthCtx, @Param('fileId') fileId: string): Promise<{ name: string; data: string }> {
    return this.docs.fileData(ctx.user.id, uuid(fileId));
  }

  @Get(':id')
  async get(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<DocDto> {
    return (await this.docs.get(ctx.user.id, uuid(id))) ?? notFound('공문');
  }

  @Post()
  create(@Auth() ctx: AuthCtx, @Body() body: any): Promise<{ id: string; duplicate: boolean }> {
    return this.docs.receive(ctx.user.id, body ?? {}, 'upload');
  }

  @Patch(':id')
  async update(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any): Promise<{ ok: true }> {
    await this.docs.update(ctx.user.id, uuid(id), body ?? {});
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ ok: true }> {
    await this.docs.remove(ctx.user.id, uuid(id));
    return { ok: true };
  }
}
