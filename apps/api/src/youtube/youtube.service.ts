/*
 * 유튜브 검색(2026-11-30 선생님 "유튜브 검색을 직접 — 유튜브 API 를 가져다 쓰자").
 * 유튜브 공식 검색 API(YouTube Data API v3, 무료 하루 약 100번 검색)를 선생님이 만든 API 열쇠로 부른다.
 * 학생 수업용이라: 안전 검색(strict), 한국어·한국, 다른 사이트에 넣을 수 있는 영상만(videoEmbeddable + 영상마다 embeddable 확인), 길이 함께.
 * 열쇠는 api_keys(provider 'youtube')에 암호화(설정 → 열쇠 저장은 PIN). AI 는 제목·설명만 보고 고르므로 넣기 전에 선생님이 확인한다.
 * 열쇠가 없어도(가져다 쓰는 사람 각자 컴퓨터 — 2026-11-30): AI 가 검색어로 [유튜브에서 찾기] 주소를 주고, 선생님이 고른 주소를
 * 유튜브의 공개 확인(oEmbed, 열쇠 없음)으로 있는 영상인지·다른 사이트에 넣을 수 있는지·제목·채널을 확인한다.
 */
import { config } from '../config';
import { decrypt } from '../common/crypto';
import { Db } from '../db/db.service';
import { youtubeId } from '@jarvis/shared';

export interface YoutubeHit {
  id: string;
  url: string;
  title: string;
  channel: string;
  /** 길이(초)·"m:ss" */
  seconds: number | null;
  length: string;
  published: string;
  description: string;
}

const API = 'https://www.googleapis.com/youtube/v3';

/** 유튜브 검색 결과 페이지 주소(열쇠 없을 때 — 선생님이 새 탭에서 고른다) */
export const youtubeSearchUrl = (q: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q.slice(0, 100))}`;

export type YoutubeCheck = { kind: 'ok'; id: string; title: string; channel: string } | { kind: 'blocked'; id: string } | { kind: 'missing'; id: string } | { kind: 'unknown'; id: string };

/**
 * 열쇠 없이 영상 확인(유튜브 oEmbed): 200 = 넣을 수 있음(제목·채널), 401·403 = 넣기 막힘, 404·400 = 없음·비공개, 그 밖(망 오류) = 모름.
 */
export async function checkYoutube(id: string, f: typeof fetch = fetch): Promise<YoutubeCheck> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8_000);
  try {
    const res = await f(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: ctl.signal });
    if (res.status === 401 || res.status === 403) return { kind: 'blocked', id };
    if (res.status === 404 || res.status === 400) return { kind: 'missing', id };
    if (!res.ok) return { kind: 'unknown', id };
    const j: any = await res.json().catch(() => ({}));
    return { kind: 'ok', id, title: plain(j?.title, 120), channel: plain(j?.author_name, 60) };
  } catch {
    return { kind: 'unknown', id };
  } finally {
    clearTimeout(t);
  }
}

/**
 * 웹 검색 결과 주소에서 유튜브 영상만 골라(중복 빼고) 유튜브 확인(oEmbed)을 통과한 것만 후보로 — 열쇠가 없을 때(2026-11-30).
 * 주소는 검색 결과에서만 온다(AI 가 지어낸 주소는 들어올 길이 없다). 길이·올린 날은 모른다.
 */
export async function youtubeFromSearch(results: { url: string }[], max = 5, f: typeof fetch = fetch): Promise<YoutubeHit[]> {
  const ids = [...new Set(results.map((r) => youtubeId(r.url)).filter((v): v is string => !!v))].slice(0, 10);
  const checks = await Promise.all(ids.map((id) => checkYoutube(id, f)));
  return checks
    .filter((c): c is Extract<YoutubeCheck, { kind: 'ok' }> => c.kind === 'ok')
    .slice(0, max)
    .map((c) => ({ id: c.id, url: `https://www.youtube.com/watch?v=${c.id}`, title: c.title, channel: c.channel, seconds: null, length: '', published: '', description: '' }));
}

/** ISO 8601 길이(PT1H2M3S) → 초 */
export function isoSeconds(d: unknown): number | null {
  const m = typeof d === 'string' ? d.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/) : null;
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}
const clock = (n: number | null) =>
  n === null
    ? ''
    : n >= 3600
      ? `${Math.floor(n / 3600)}:${String(Math.floor((n % 3600) / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
      : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
const plain = (s: unknown, max: number) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export class YoutubeService {
  constructor(private readonly db: Db) {}

  async hasKey(userId: string): Promise<boolean> {
    return !!(await this.db.one("select 1 from api_keys where user_id = $1 and provider = 'youtube'", [userId]));
  }

  private async key(userId: string): Promise<string | null> {
    const r = await this.db.one<{ key_encrypted: string }>("select key_encrypted from api_keys where user_id = $1 and provider = 'youtube'", [userId]);
    return r ? decrypt(r.key_encrypted, config.masterKey) : null;
  }

  private async get(path: string, params: Record<string, string>, key: string): Promise<any> {
    const q = new URLSearchParams({ ...params, key });
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try {
      const res = await fetch(`${API}/${path}?${q}`, { signal: ctl.signal, headers: { accept: 'application/json' } });
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? '';
        if (/quota/i.test(reason)) throw new Error('오늘 유튜브 검색 한도를 다 썼어요(구글 무료 한도 — 내일 다시). 주소를 직접 주셔도 돼요.');
        if (/keyInvalid|API_KEY_INVALID|badRequest/i.test(reason) || res.status === 400) throw new Error('유튜브 API 열쇠가 맞지 않아요. 설정 → 일반의 유튜브 검색 열쇠를 확인해 주세요.');
        if (res.status === 403) throw new Error('이 열쇠로는 유튜브 검색을 쓸 수 없어요. 구글 클라우드에서 "YouTube Data API v3"를 사용 설정했는지 확인해 주세요.');
        throw new Error(`유튜브 검색이 실패했어요(${res.status}).`);
      }
      return body;
    } catch (e: any) {
      if (e?.name === 'AbortError') throw new Error('유튜브가 늦게 답해요. 잠시 뒤 다시 해 주세요.');
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  /** 검색 — 넣을 수 있는(embeddable) 영상만, 안전 검색, 한국어. 열쇠가 없으면 null */
  async search(userId: string, query: string, max = 5): Promise<YoutubeHit[] | null> {
    const key = await this.key(userId);
    if (!key) return null;
    const q = plain(query, 100);
    if (!q) return [];
    const found = await this.get(
      'search',
      { part: 'snippet', type: 'video', q, maxResults: String(Math.min(10, Math.max(3, max * 2))), safeSearch: 'strict', videoEmbeddable: 'true', regionCode: 'KR', relevanceLanguage: 'ko' },
      key,
    );
    const ids: string[] = (found?.items ?? []).map((i: any) => i?.id?.videoId).filter((v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v as string));
    if (ids.length === 0) return [];
    const info = await this.get('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') }, key);
    const hits: YoutubeHit[] = [];
    for (const v of info?.items ?? []) {
      if (v?.status?.embeddable === false || v?.status?.privacyStatus !== 'public') continue;
      const seconds = isoSeconds(v?.contentDetails?.duration);
      hits.push({
        id: v.id,
        url: `https://www.youtube.com/watch?v=${v.id}`,
        title: plain(v?.snippet?.title, 120),
        channel: plain(v?.snippet?.channelTitle, 60),
        seconds,
        length: clock(seconds),
        published: String(v?.snippet?.publishedAt ?? '').slice(0, 10),
        description: plain(v?.snippet?.description, 200),
      });
    }
    return hits.slice(0, max);
  }
}
