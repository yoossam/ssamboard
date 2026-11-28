/*
 * 안내 페이지(2026-11-29 학교 업무 흐름 ③, 세 모델 합의 E).
 * 블록 config.page = 초안, config.published = 바깥에 보이는 게시본({...초안, at}). 초안을 고쳐도 [게시]하기 전에는 바깥이 바뀌지 않는다.
 * 본문은 글자만: 빈 줄로 단락, "## " 로 시작하면 소제목. HTML 은 쓰지 않는다(그릴 때 모두 escape). 링크는 https 만.
 */
export interface PageLink {
  title: string;
  url: string;
}
export interface PageSpec {
  body: string;
  links: PageLink[];
  /** 문의(업무 연락처 — 개인 휴대전화는 넣지 말라고 안내) */
  contact: string;
}
export interface PublishedPage extends PageSpec {
  at: string;
}

export const PAGE_BODY_MAX = 20_000;
export const PAGE_LINKS_MAX = 20;

export function checkPage(input: unknown): { ok: true; page: PageSpec } | { ok: false; error: string } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const body = typeof o.body === 'string' ? o.body.replace(/\r\n/g, '\n').slice(0, PAGE_BODY_MAX) : '';
  const contact = typeof o.contact === 'string' ? o.contact.trim().slice(0, 300) : '';
  const raw = Array.isArray(o.links) ? o.links : [];
  if (raw.length > PAGE_LINKS_MAX) return { ok: false, error: `링크는 ${PAGE_LINKS_MAX}개까지입니다.` };
  const links: PageLink[] = [];
  for (const l of raw) {
    const r = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
    const url = typeof r.url === 'string' ? r.url.trim() : '';
    // 공용 패키지는 URL 객체 없이 — https://호스트.도메인 모양만, 공백·따옴표·꺾쇠 없음
    const ok = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#][^\s"'<>]*)?$/i.test(url);
    if (!ok) return { ok: false, error: `https 로 시작하는 주소만 넣을 수 있습니다: ${url.slice(0, 80)}` };
    links.push({ title: (typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url).slice(0, 120), url: url.slice(0, 2000) });
  }
  if (!body.trim() && links.length === 0) return { ok: false, error: '본문이나 링크가 하나는 있어야 합니다.' };
  return { ok: true, page: { body, links, contact } };
}

/** 본문 → 소제목·단락 */
export function pageParts(body: string): ({ h: string } | { p: string })[] {
  const out: ({ h: string } | { p: string })[] = [];
  for (const chunk of body.split(/\n{2,}/)) {
    const lines = chunk.split('\n');
    let para: string[] = [];
    const flush = () => {
      const t = para.join('\n').trim();
      if (t) out.push({ p: t });
      para = [];
    };
    for (const line of lines) {
      if (/^#{1,3}\s+/.test(line)) {
        flush();
        out.push({ h: line.replace(/^#{1,3}\s+/, '').trim() });
      } else para.push(line);
    }
    flush();
  }
  return out;
}

/** 초안이 게시본과 다른가 */
export function pageChanged(page: PageSpec | undefined, published: PublishedPage | undefined): boolean {
  if (!page) return false;
  if (!published) return true;
  return page.body !== published.body || page.contact !== published.contact || JSON.stringify(page.links) !== JSON.stringify(published.links);
}
