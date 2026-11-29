import type { AiStreamEvent } from '@jarvis/shared';
import { useApp } from './store';

// 서버와 주고받는 한 곳. 브라우저는 API 키·토큰·DB에 직접 닿지 않고 모두 이 경로를 거친다(6장).
//
// 두 트랙(docs/TWO_EDITIONS_PLAN.md): 화면은 `api`·`streamAi` 로만 부르고, 그 뒤에서 보내는 fetch 만 트랙마다 다르다.
//   서버 트랙          — 브라우저 fetch 로 이 사이트의 /api 에 보낸다(아래 기본값).
//   구글 드라이브 트랙 — 브라우저 안 작은 서버(apps/local, 서버 코드 그대로 + PGlite)의 fetch 를 setFetcher() 로 끼운다.
// 화면 코드에 fetch('/api…')를 새로 쓰지 않는다. 지금 남은 예외 둘: AI 화면 틀 주소(board/view.tsx), 구글 로그인 넘기기(screens/Gate.tsx).

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
let send: Fetcher = (input, init) => fetch(input, init);
/** 트랙에 맞는 fetch 를 끼운다. 앱이 시작할 때 한 번만 부른다. */
export function setFetcher(next: Fetcher): void {
  send = next;
}

export type AiMessageBody = {
  text: string;
  data?: string;
  context_block_ids?: string[];
  conversation_id?: string;
  images?: { media_type: string; data: string }[];
  files?: { name: string; data: string }[];
  links?: string[];
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, any> = {},
  ) {
    super(message);
  }
}

function csrfToken(): string {
  const found = document.cookie.split('; ').find((c) => c.startsWith('jv_csrf='));
  return found ? decodeURIComponent(found.slice('jv_csrf='.length)) : '';
}

async function failure(res: Response): Promise<ApiError> {
  let data: Record<string, any> = {};
  try {
    data = await res.json();
  } catch {
    /* 본문이 JSON이 아니면 상태 코드만 쓴다. */
  }
  const raw = Array.isArray(data.message) ? data.message.join(' ') : data.message;
  const message = typeof raw === 'string' && raw ? raw : res.status >= 500 ? '서버에서 문제가 생겼습니다. 잠시 뒤 다시 시도하세요.' : `요청을 처리하지 못했습니다(${res.status}).`;
  // 서버가 잠겼다고 하면 화면도 바로 잠근다(AUTH-5·6). 세션이 끝났으면 로그인 화면으로 보낸다.
  if (res.status === 423) useApp.getState().markLocked();
  if (res.status === 401) useApp.getState().markSignedOut();
  return new ApiError(message, res.status, data);
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken();
  headers['X-Board'] = useApp.getState().boardKind;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await send(`/api${path}`, {
      method,
      headers,
      body: payload,
      credentials: 'same-origin',
      signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError('서버에 연결할 수 없습니다. 네트워크를 확인하세요.', 0);
  }
  if (!res.ok) throw await failure(res);
  if (res.status === 204) return undefined as T;
  // 본문이 비었거나 JSON 이 아니면(프록시가 HTML 을 준 경우 등) 알아보기 쉬운 오류로(제미나이 검토)
  const raw = await res.text();
  if (!raw) return undefined as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ApiError('서버 응답을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.', res.status);
  }
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body ?? {}),
};

export function errorMessage(e: unknown): string {
  return e instanceof Error && e.message ? e.message : '요청을 처리하지 못했습니다.';
}

/** SSE 본문을 끝까지 읽어 이벤트마다 onEvent */
async function readSse(res: Response, onEvent: (event: AiStreamEvent) => void): Promise<void> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (chunk: string) => {
    const data = chunk
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    try {
      onEvent(JSON.parse(data) as AiStreamEvent);
    } catch {
      /* 잘린 조각은 버린다. */
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // \r\n 줄바꿈으로 오는 경우도 같게(제미나이 검토)
    buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n'); // 조각 경계에서 \r·\n 이 갈려도
    let cut = buffer.indexOf('\n\n');
    while (cut >= 0) {
      flush(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 2);
      cut = buffer.indexOf('\n\n');
    }
  }
  buffer += decoder.decode().replace(/\r\n/g, '\n');
  for (const chunk of buffer.split('\n\n')) if (chunk.trim()) flush(chunk);
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), reject(new DOMException('aborted', 'AbortError'))), { once: true });
  });

/**
 * 돌고 있는 AI 작업을 from 번째 일부터 끝까지 이어 받는다(2026-11-29 "CLI 처럼" — 서버 작업은 연결과 상관없이 계속 돈다).
 * 연결이 끊기면 잠깐 쉬었다가 받은 데부터 다시 붙는다(20번까지).
 */
export async function followAi(jobId: string, from: number, onEvent: (event: AiStreamEvent) => void, signal: AbortSignal): Promise<void> {
  let count = from;
  let ended = false;
  const handle = (e: AiStreamEvent) => {
    count++;
    if (e.type === 'done' || e.type === 'error') ended = true;
    onEvent(e);
  };
  for (let tries = 0; !ended && tries < 20; tries++) {
    if (tries > 0) await sleep(Math.min(10_000, 1000 * 2 ** Math.min(tries - 1, 3)), signal);
    let res: Response;
    try {
      res = await send(`/api/ai/jobs/${jobId}/stream?from=${count}`, { credentials: 'same-origin', headers: { Accept: 'text/event-stream' }, signal });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
      continue;
    }
    if (!res.ok || !res.body) throw await failure(res);
    try {
      await readSse(res, handle);
      // 끝까지 받았는데 done 이 없으면 작업이 끝난 것(오류 등) — 더 붙지 않는다
      if (!ended) ended = true;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e;
    }
  }
  if (!ended) throw new ApiError('연결이 자꾸 끊겨요. 작업은 서버에서 계속되니, 잠시 뒤 대화를 다시 열어 결과를 확인해 주세요.', 0);
}

/** AI 창 입력. 응답은 SSE로 조금씩 온다(ONE-8). 연결이 끊기면 같은 작업에 다시 붙는다(followAi). */
export async function streamAi(body: AiMessageBody, onEvent: (event: AiStreamEvent) => void, signal: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await send('/api/ai/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken(),
        Accept: 'text/event-stream',
        'X-Board': useApp.getState().boardKind,
      },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError('서버에 연결할 수 없습니다. 네트워크를 확인하세요.', 0);
  }
  if (!res.ok || !res.body) throw await failure(res);
  let jobId: string | undefined;
  let count = 0;
  let ended = false;
  try {
    await readSse(res, (e) => {
      count++;
      if (e.type === 'job') jobId = e.id;
      if (e.type === 'done' || e.type === 'error') ended = true;
      onEvent(e);
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError' || !jobId) throw e;
  }
  // 연결이 중간에 끊겼으면(휴대폰 잠금·네트워크 바뀜) 서버에서 계속 도는 작업에 다시 붙는다
  if (!ended && jobId) await followAi(jobId, count, onEvent, signal);
}
