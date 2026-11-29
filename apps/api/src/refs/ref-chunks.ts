/*
 * 큰 자료 나눠 올리기(2026-11-29 — 교과서 PDF 150MB+). 앞단 Cloudflare 가 요청 하나를 100MB 까지만 받아 20MB 조각으로 받는다.
 * 조각은 임시 파일에 차례로 이어 붙이고(순서·크기 검사), 다 받으면 RefsService.addFile 로 넘긴다. 받다 만 것은 1시간 뒤 지운다.
 */
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { REF_CHUNK_BYTES, REF_MAX_BYTES } from '@jarvis/shared';
import { bad, notFound } from '../common/http';
import { config } from '../config';

interface Session {
  userId: string;
  name: string;
  size: number;
  received: number;
  path: string;
  expires: number;
  busy: boolean;
}

const sessions = new Map<string, Session>();
const TTL = 60 * 60 * 1000;

async function sweep(): Promise<void> {
  const now = Date.now();
  for (const [id, s] of sessions)
    if (s.expires < now && !s.busy) {
      sessions.delete(id);
      await rm(s.path, { force: true }).catch(() => undefined);
    }
}

export async function startChunks(userId: string, name: unknown, size: unknown): Promise<{ id: string; chunk: number }> {
  await sweep();
  const n = typeof size === 'number' && Number.isSafeInteger(size) ? size : -1;
  if (typeof name !== 'string' || !name.trim()) bad('파일 이름이 없습니다.');
  if (n <= 0 || n > REF_MAX_BYTES) bad(`파일 하나는 ${Math.floor(REF_MAX_BYTES / 1024 / 1024)}MB 까지예요.`);
  if ([...sessions.values()].filter((s) => s.userId === userId).length >= 3) bad('올리는 중인 파일이 많아요. 끝난 뒤 다시 해 주세요.');
  const id = randomBytes(16).toString('hex');
  const dir = join(config.uploadDir, 'tmp-refs');
  await mkdir(dir, { recursive: true });
  sessions.set(id, { userId, name: String(name).slice(0, 150), size: n, received: 0, path: join(dir, id), expires: Date.now() + TTL, busy: false });
  return { id, chunk: REF_CHUNK_BYTES };
}

function own(userId: string, id: string): Session {
  const s = /^[0-9a-f]{32}$/.test(id) ? sessions.get(id) : undefined;
  if (!s || s.userId !== userId) notFound('올리기');
  return s!;
}

export async function putChunk(userId: string, id: string, offset: unknown, data: Buffer | undefined): Promise<{ received: number }> {
  const s = own(userId, id);
  if (s.busy) bad('앞 조각을 받는 중이에요.');
  if (!data || data.length === 0 || data.length > REF_CHUNK_BYTES) bad('조각 크기가 맞지 않아요.');
  if (Number(offset) !== s.received) bad(`조각 순서가 맞지 않아요(받은 곳 ${s.received}).`);
  if (s.received + data!.length > s.size) bad('파일 크기보다 많이 보냈어요.');
  s.busy = true;
  try {
    await appendFile(s.path, data!);
    s.received += data!.length;
    s.expires = Date.now() + TTL;
  } finally {
    s.busy = false;
  }
  return { received: s.received };
}

/** 다 받았으면 파일을 넘기고(호출한 쪽이 저장) 임시 파일을 지운다 */
export async function finishChunks(userId: string, id: string): Promise<{ name: string; buffer: Buffer }> {
  const s = own(userId, id);
  if (s.busy) bad('조각을 받는 중이에요.');
  if (s.received !== s.size) bad(`아직 다 받지 못했어요(${s.received}/${s.size}).`);
  s.busy = true;
  try {
    const buffer = await readFile(s.path);
    return { name: s.name, buffer };
  } finally {
    sessions.delete(id);
    await rm(s.path, { force: true }).catch(() => undefined);
  }
}
