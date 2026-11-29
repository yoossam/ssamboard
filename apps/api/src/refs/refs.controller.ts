import { Body, Controller, Delete, Get, Param, Patch, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { REF_CHUNK_BYTES, REF_MAX_BYTES_LOCAL, type RefDto } from '@jarvis/shared';
import { finishChunks, putChunk, startChunks } from './ref-chunks';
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

  /** 한 번에 올리기 — 드라이브판(브라우저 안)과 작은 파일. 서버판 큰 파일은 아래 조각 올리기 */
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Math.max(REF_CHUNK_BYTES * 4, REF_MAX_BYTES_LOCAL), files: 1 } }))
  add(@Auth() ctx: AuthCtx, @UploadedFile() file: Express.Multer.File | undefined): Promise<RefDto> {
    if (!file) bad('파일이 없습니다.');
    // multer 는 이름을 latin1 로 읽는다 — UTF-8 로 되돌린다
    return this.refs.addFile(ctx.user.id, Buffer.from(file!.originalname, 'latin1').toString('utf8'), file!.buffer);
  }

  /** 나눠 올리기(교과서 PDF 150MB+ — 앞단 Cloudflare 의 요청 하나 100MB 한도를 피한다) */
  @Post('chunks')
  start(@Auth() ctx: AuthCtx, @Body() body: any): Promise<{ id: string; chunk: number }> {
    return startChunks(ctx.user.id, body?.name, body?.size);
  }

  @Post('chunks/:id')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: REF_CHUNK_BYTES + 1024 * 1024, files: 1 } })) // 꼭 20MB 조각도 받게 여유
  chunk(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any, @UploadedFile() file: Express.Multer.File | undefined): Promise<{ received: number }> {
    return putChunk(ctx.user.id, id, body?.offset, file?.buffer);
  }

  @Post('chunks/:id/finish')
  async finish(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<RefDto> {
    const f = await finishChunks(ctx.user.id, id);
    return this.refs.addFile(ctx.user.id, f.name, f.buffer);
  }

  /** 원본 내려받기·열기(큰 파일도 — base64 JSON 대신 파일 그대로) */
  @Get(':id/raw')
  async raw(@Auth() ctx: AuthCtx, @Param('id') id: string, @Res() res: Response): Promise<void> {
    const f = await this.refs.raw(ctx.user.id, uuid(id));
    res.setHeader('Content-Type', f.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${f.mime === 'application/pdf' || f.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // PDF 는 크롬 PDF 보기가 sandbox 문서에선 안 열려 빼고, 나머지(그림·문서 내려받기)는 격리
    if (f.mime !== 'application/pdf') res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(f.data);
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
