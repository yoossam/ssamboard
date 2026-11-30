import 'reflect-metadata';
import { Logger, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { runWithBoard } from './common/board-context';
import { assertConfig, config } from './config';
import { Db, runMigrations } from './db/db.service';

/**
 * 보안 헤더(5장). CSP로 외부 이미지·iframe·스크립트를 막고(ONE-12), Google Picker에 필요한 출처만 예외로 둔다.
 * img-src는 'self' data: 뿐이라 AI 출력이나 메모에 든 외부 이미지는 불러오지 않는다.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://apis.google.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' https://apis.google.com https://www.googleapis.com",
  // 'self' 는 AI 화면 블록의 바깥 틀(/api/blocks/:id/frame)이다. 그 안의 격리된 틀은 view-frame.ts 의 정책을 따른다.
  "frame-src 'self' https://docs.google.com https://drive.google.com https://content.googleapis.com https://www.youtube-nocookie.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // 다른 사이트가 이 보드를 새 창으로 열어도 그 창과 이어지지 않게 한다(window.opener 가 끊긴다).
  // AI 화면 블록의 격리된 코드가 보드를 연 바깥 창에 postMessage 로 자료를 건네는 길을 막는다.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // 마이크는 쌤보드 자기 화면에서만(🎤 말로 입력하기, 2026-11-29) — 다른 곳(틀 안 AI 화면 등)은 여전히 막는다
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

async function bootstrap(): Promise<void> {
  assertConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Cloudflare Tunnel이나 Caddy 뒤에서 돌기 때문에 프록시가 알려 준 주소를 믿는다(속도 제한·감사 로그의 IP).
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(cookieParser());
  // 이 요청이 보는 보드(업무·수업, 기기마다) — common/board-context.ts
  app.use((req: Request, _res: Response, next: NextFunction) => runWithBoard(req.headers['x-board'], next));
  // AI 창의 이미지 첨부(최대 4장, 화면에서 줄여 보냄) 때문에 2MB → 16MB(2026-11-27). 다른 요청은 각자 글자 수를 따로 막는다.
  app.useBodyParser('json', { limit: '16mb' });
  // 자료실 올리기(조각 20MB·한 번에 80MB·합치기는 파일 전체를 메모리로)는 서버 전체에서 동시에 2개까지 — 큰 파일을 한꺼번에 보내 메모리를 다 쓰지 못하게(코덱스 검토).
  // 화면은 하나씩 차례로 올린다. 로그인 검사는 뒤의 가드가 한다.
  let refUploads = 0;
  app.use('/api/refs', (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !(req.path === '/' || /^\/chunks\/[0-9a-f]{32}(\/finish)?$/.test(req.path))) return next();
    if (refUploads >= 2) {
      res.status(429).json({ statusCode: 429, message: '다른 파일을 올리는 중이에요. 잠시 뒤 다시 해 주세요.' });
      return;
    }
    refUploads++;
    let done = false;
    const release = () => {
      if (!done) {
        done = true;
        refUploads--;
      }
    };
    res.on('finish', release);
    res.on('close', release);
    next();
  });
  // 공유 페이지(/s/<열쇠>)와 학생 퀴즈(/q/<열쇠>)는 /api 밖에서 로그인 없이 연다(shares.controller.ts, quizzes.controller.ts)
  app.setGlobalPrefix('api', {
    exclude: [
      'health',
      { path: 's/:token', method: RequestMethod.GET },
      { path: 'q/:token', method: RequestMethod.GET },
      { path: 'q/:token', method: RequestMethod.POST },
      { path: 'l/:token', method: RequestMethod.GET },
      { path: 'l/:token/raw', method: RequestMethod.GET },
    ],
  });
  app.enableShutdownHooks();

  const applied = await runMigrations(app.get(Db).pool);
  if (applied.length > 0) Logger.log(`DB 마이그레이션 적용: ${applied.join(', ')}`, 'Bootstrap');

  // 빌드한 웹 앱을 같은 서버에서 내보낸다. 보드는 단일 URL(/)이므로 API가 아닌 GET은 모두 index.html로 보낸다(ONE-1).
  const index = join(config.webDist, 'index.html');
  if (existsSync(index)) {
    app.useStaticAssets(config.webDist, {
      index: false,
      setHeaders: (res, path) => {
        // 해시가 붙은 파일만 오래 캐시하고, index.html·서비스 워커·매니페스트는 매번 확인한다.
        res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        req.method !== 'GET' ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/s/') ||
        req.path.startsWith('/q/') ||
        req.path.startsWith('/l/') ||
        req.path === '/health' ||
        /\.[a-z0-9]+$/i.test(req.path)
      )
        return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(index);
    });
  } else {
    Logger.warn(`웹 빌드가 없습니다(${config.webDist}). API만 엽니다.`, 'Bootstrap');
  }

  await app.listen(config.port, '0.0.0.0');
  Logger.log(`쌤보드가 ${config.publicUrl} (포트 ${config.port})에서 실행 중입니다.`, 'Bootstrap');
}

bootstrap().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
