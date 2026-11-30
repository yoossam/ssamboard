import { checkYoutube } from '../youtube/youtube.service';
import { join } from 'node:path';
import { embeddedFontCss } from '../boards/view-frame';
import { Body, Controller, Delete, Get, Param, Post, Query, Res } from '@nestjs/common';
import { FREE_WRAPPER_CSP, freeWrapperHtml, LESSON_FREE_CSP, renderLessonHtml, wrapFreeHtml, type LessonDto, type LessonSpec } from '@jarvis/shared';
import type { Response } from 'express';
import { Auth, Public, type AuthCtx } from '../auth/auth.types';
import { notFound, uuid } from '../common/http';
import { config } from '../config';
import { LessonsService } from './lessons.service';

/** 쌤보드 글꼴(에이투지체)을 문서 안에 — AI 화면 틀과 같은 방법(격리 틀에서도 따로 받지 않게) */
const lessonFontCss = () => embeddedFontCss(join(config.webDist, 'fonts'));

/** 자유 HTML 안쪽 문서 — CSP sandbox(다른 출처)·네트워크·폼·바깥 그림 막기. 겉 문서(같은 출처)에서만 띄운다 */
function sendFreeRaw(res: Response, html: string): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', `sandbox allow-scripts; ${LESSON_FREE_CSP}; frame-ancestors 'self'`);
  res.type('html').send(wrapFreeHtml(html, lessonFontCss()));
}

/**
 * 수업자료를 HTML 로 내보낸다. 틀 방식은 스크립트 없는 문서, 자유 HTML 은 CSP sandbox(다른 출처)+네트워크·폼·바깥 그림 막기.
 * 어느 쪽도 마이크·카메라·위치를 쓰지 못하고, 검색에 걸리지 않는다.
 */
export function sendLesson(
  res: Response,
  doc: { mode: 'template' | 'free'; spec?: LessonSpec | null; html?: string | null; title?: string },
  view: 'teacher' | 'student',
  ancestors: string,
  rawUrl?: string,
  selfUrl?: string,
): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Frame-Options', ancestors === "'none'" ? 'DENY' : 'SAMEORIGIN');
  // 틀 방식은 주소(도메인)만 보낸다 — 유튜브가 보낸 곳이 없는 넣기 재생을 거절한다(2026-11-30). 경로(학생 링크 열쇠)는 안 보낸다
  if (doc.mode !== 'free') res.setHeader('Referrer-Policy', 'strict-origin');
  if (doc.mode === 'free') {
    // 겉 문서(스크립트 없음) — 안쪽 틀이 바깥 주소로 가지 못하게 frame-src 'self'
    res.setHeader('Content-Security-Policy', `${FREE_WRAPPER_CSP}; frame-ancestors ${ancestors}`);
    res.type('html').send(freeWrapperHtml(doc.title ?? '수업자료', rawUrl ?? '', selfUrl));
    return;
  }
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'self' https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors ${ancestors}`,
  );
  res.type('html').send(renderLessonHtml(doc.spec as LessonSpec, view, config.publicUrl, lessonFontCss(), selfUrl));
}

@Controller('lessons')
export class LessonsController {
  constructor(private readonly lessons: LessonsService) {}

  @Get()
  list(@Auth() ctx: AuthCtx): Promise<LessonDto[]> {
    return this.lessons.list(ctx.user.id);
  }

  @Get(':id')
  async get(@Auth() ctx: AuthCtx, @Param('id') id: string) {
    return (await this.lessons.get(ctx.user.id, uuid(id))) ?? notFound('수업자료');
  }

  /** 앱 안 미리 보기·교실 화면 틀(초안). view=student 면 정답·메모를 뺀다 */
  @Get(':id/frame')
  async frame(@Auth() ctx: AuthCtx, @Param('id') id: string, @Query('view') view: string, @Query('download') download: string, @Res() res: Response): Promise<void> {
    const l = await this.lessons.get(ctx.user.id, uuid(id));
    if (!l) notFound('수업자료');
    // HTML 파일로 내려받기(2026-11-30 "HTML 로 결과를 빼 주고") — 학생용, 글꼴까지 넣은 한 파일(인터넷 없이도 열림)
    if (download === '1') {
      const html =
        l!.mode === 'free' ? wrapFreeHtml(l!.html ?? '', lessonFontCss()) : renderLessonHtml(l!.spec as LessonSpec, 'student', config.publicUrl, lessonFontCss(), l!.publish_url ?? undefined);
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${l!.title.replace(/[\\/:*?"<>|]/g, '_')}.html`)}`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type('application/octet-stream').send(html);
      return;
    }
    // 교사용 화면(교실 TV)에는 학생 링크 QR 을 모서리에
    sendLesson(res, l!, view === 'student' ? 'student' : 'teacher', "'self'", `/api/lessons/${l!.id}/raw`, l!.publish_url ?? undefined);
  }

  /** 자유 HTML 안쪽 문서(겉 문서 /frame 안에서만) */
  @Get(':id/raw')
  async raw(@Auth() ctx: AuthCtx, @Param('id') id: string, @Res() res: Response): Promise<void> {
    const l = await this.lessons.get(ctx.user.id, uuid(id));
    if (!l || l.mode !== 'free') notFound('수업자료');
    sendFreeRaw(res, l!.html ?? '');
  }

  @Post(':id/publish')
  publish(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any) {
    return this.lessons.publish(ctx.user.id, uuid(id), Number(body?.days) || 30);
  }

  @Post(':id/unpublish')
  async unpublish(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ ok: true }> {
    await this.lessons.unpublish(ctx.user.id, uuid(id));
    return { ok: true };
  }

  /** 영상 넣기(AI 없이 — 주소·구간·자리) */
  @Post(':id/video')
  async video(@Auth() ctx: AuthCtx, @Param('id') id: string, @Body() body: any): Promise<{ ok: true }> {
    await this.lessons.setVideo(ctx.user.id, uuid(id), body ?? {}, (v) => checkYoutube(v));
    return { ok: true };
  }

  @Post(':id/duplicate')
  duplicate(@Auth() ctx: AuthCtx, @Param('id') id: string) {
    return this.lessons.duplicate(ctx.user.id, uuid(id));
  }

  @Delete(':id')
  async remove(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ ok: true }> {
    await this.lessons.remove(ctx.user.id, uuid(id));
    return { ok: true };
  }
}

/** 학생이 여는 수업자료(로그인 없음): GET /l/<열쇠> — 게시본만, 만료·철회면 410. /api 밖(main.ts 접두사 예외). 서버판만 */
@Controller('l')
export class PublicLessonController {
  constructor(private readonly lessons: LessonsService) {}

  @Public()
  @Get(':token')
  async page(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const doc = await this.lessons.byToken(token);
    if (!doc) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
      res
        .status(410)
        .type('html')
        .send(
          '<!doctype html><meta charset="utf-8"><title>쌤보드</title><p style="font:18px system-ui;padding:40px;text-align:center">수업자료 링크가 끝났거나 없는 주소입니다. 선생님께 새 링크를 받으세요.</p>',
        );
      return;
    }
    sendLesson(res, doc, 'student', "'none'", `/l/${token}/raw`, `${config.publicUrl}/l/${token}`);
  }

  @Public()
  @Get(':token/raw')
  async raw(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const doc = await this.lessons.byToken(token);
    if (!doc || doc.mode !== 'free') {
      res.status(410).type('text').send('');
      return;
    }
    sendFreeRaw(res, doc.html ?? '');
  }
}
