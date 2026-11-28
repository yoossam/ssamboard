/*
 * 바깥 API 연결(2026-11-29 학교 업무 흐름 ⑥, 세 모델 합의 G) — 서버판만.
 * 연결 하나 = https 주소 하나(origin) + 허용 경로 앞부분 목록 + 열쇠 넣는 방식. GET 만 부른다(쓰기 없음).
 * 열쇠는 사용자가 설정에서 PIN 과 함께 넣고(AI 를 거치지 않음), AI·로그·블록에는 나가지 않는다.
 * AI 는 연결 틀(주소·경로·열쇠 방식)만 제안하고(계획 → 승인), 결과는 표·화면 블록으로 그린다.
 */
export type ApiAuthKind = 'none' | 'header' | 'query' | 'bearer';
export interface ApiSpec {
  /** https://host[:port] — 경로 없이 */
  base_url: string;
  /** 부를 수 있는 경로 앞부분(예: /v1/schools). 1~10개 */
  paths: string[];
  auth: { kind: ApiAuthKind; /** header·query 일 때 이름(예: X-API-Key, serviceKey) */ name?: string };
  /** 무엇을 하는 API 인지(사람·AI 가 읽음) */
  description: string;
}
export interface ApiConnectionDto extends ApiSpec {
  id: string;
  name: string;
  has_key: boolean;
  last_error: string | null;
}

const HOST_RE = /^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d{2,5})?$/i;
const PATH_RE = /^\/[A-Za-z0-9._~\-/]{0,200}$/;
const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function checkApiSpec(input: unknown): { ok: true; spec: ApiSpec } | { ok: false; error: string } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const base = typeof o.base_url === 'string' ? o.base_url.trim().replace(/\/+$/, '') : '';
  if (!HOST_RE.test(base)) return { ok: false, error: 'base_url 은 https://도메인 모양이어야 합니다(경로·IP 주소 없이).' };
  const paths = (Array.isArray(o.paths) ? o.paths : []).map((p: unknown) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean);
  if (paths.length === 0 || paths.length > 10) return { ok: false, error: '허용 경로(paths)는 1~10개입니다(예: /v1/items).' };
  for (const p of paths) if (!PATH_RE.test(p) || p.includes('..')) return { ok: false, error: `허용 경로가 잘못됐습니다: ${p}` };
  const kind = (['none', 'header', 'query', 'bearer'] as const).includes(o.auth?.kind) ? (o.auth.kind as ApiAuthKind) : 'none';
  const name = typeof o.auth?.name === 'string' ? o.auth.name.trim() : '';
  if ((kind === 'header' || kind === 'query') && !NAME_RE.test(name)) return { ok: false, error: '열쇠 이름(auth.name, 예: X-API-Key·serviceKey)이 필요합니다.' };
  if (kind === 'header' && /^(host|cookie|content-length|transfer-encoding|connection)$/i.test(name)) return { ok: false, error: '그 머리글 이름은 쓸 수 없습니다.' };
  return {
    ok: true,
    spec: { base_url: base, paths, auth: kind === 'header' || kind === 'query' ? { kind, name } : { kind }, description: typeof o.description === 'string' ? o.description.trim().slice(0, 500) : '' },
  };
}

/** 부를 경로가 허용 경로 앞부분 중 하나로 시작하는지(경로 조각 단위) */
export function apiPathAllowed(spec: ApiSpec, path: string): boolean {
  if (!PATH_RE.test(path) || path.includes('..') || path.includes('//')) return false;
  return spec.paths.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`));
}
