import { Body, Controller, Delete, Get, Param, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { REF_MAX_BYTES, type RefDto } from '@jarvis/shared';
import { Auth, type AuthCtx } from '../auth/auth.types';
import { bad, uuid } from '../common/http';
import { RefsService } from './refs.service';

/** 자료실(업무·수업, 2026-11-29). 올리기는 파일 하나씩 multipart(큰 PDF — JSON 16MB 한도를 피한다). 로그인 검사가 파일 읽기보다 먼저 돈다(가드 → 인터셉터). */
@Controller('refs')
export class RefsController {
  constructor(private readonly refs: RefsService) {}

  @Get()
  list(@Auth() ctx: AuthCtx): Promise<RefDto[]> {
    return this.refs.list(ctx.user.id);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: REF_MAX_BYTES, files: 1 } }))
  add(@Auth() ctx: AuthCtx, @UploadedFile() file: Express.Multer.File | undefined): Promise<RefDto> {
    if (!file) bad('파일이 없습니다.');
    // multer 는 이름을 latin1 로 읽는다 — UTF-8 로 되돌린다
    return this.refs.addFile(ctx.user.id, Buffer.from(file!.originalname, 'latin1').toString('utf8'), file!.buffer);
  }

  @Get(':id/file')
  file(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ name: string; mime: string; data: string }> {
    return this.refs.file(ctx.user.id, uuid(id));
  }

  /** AI 로 다시 분류(하루 한도 안, 설정과 상관없이 선생님이 누른 것) */
  @Post(':id/classify')
  async classify(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ result: 'done' | 'skip' }> {
    return { result: await this.refs.autoClassify(ctx.user.id, uuid(id), true) };
  }

  @Patch(':id')
  update(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any): Promise<RefDto> {
    return this.refs.update(ctx.user.id, uuid(id), body ?? {});
  }

  @Delete(':id')
  async remove(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ ok: true }> {
    await this.refs.remove(ctx.user.id, uuid(id));
    return { ok: true };
  }
}
