/*
 * 수업자료(2026-11-29 선생님 "수업자료를 만들라고 하면 AI 가 HTML 수업자료를 만들어 띄워 준다" — 두 방식 모두).
 *  ① 틀 방식(template): AI 는 내용(LessonSpec)만 짜고, renderLessonHtml 이 정해 둔 디자인으로 그린다. 글자는 모두 escape, 스크립트 없음.
 *     교사용(정답·메모 보임)과 학생용(정답·메모 뺌)을 같은 내용에서 그린다.
 *  ② 자유 HTML(free): AI 가 HTML·CSS·JS 를 직접 쓴다(움직이는 활동). 화면은 격리 틀(sandbox, 다른 출처)에서만 돌리고
 *     LESSON_FREE_CSP 로 네트워크·폼 보내기·바깥 그림을 막는다. 저장 전 checkFreeHtml 이 바깥 주소·네트워크·이동 코드를 거절한다.
 * 합의: docs/LESSON_PAGE_2026-11-29.md
 */
import { qrMatrix, qrSvgPath } from './qr';

export const LESSON_SECTION_KINDS = ['intro', 'concept', 'material', 'video', 'activity', 'discussion', 'practice', 'quiz', 'wrapup', 'homework'] as const;
export type LessonSectionKind = (typeof LESSON_SECTION_KINDS)[number];
export const LESSON_SECTION_LABEL: Record<LessonSectionKind, string> = {
  intro: '도입',
  concept: '핵심 개념',
  material: '자료',
  video: '영상',
  activity: '활동',
  discussion: '생각 나누기',
  practice: '연습 문제',
  quiz: '퀴즈',
  wrapup: '정리',
  homework: '과제·다음 차시',
};
export const LESSON_SECTION_ICON: Record<LessonSectionKind, string> = {
  intro: '💡',
  concept: '📘',
  material: '🖼️',
  video: '🎬',
  activity: '🧩',
  discussion: '💬',
  practice: '✏️',
  quiz: '✅',
  wrapup: '🎯',
  homework: '📌',
};

/** 구성 종류마다 색(수업 흐름 막대·번호 동그라미) — 말차 바탕에 어울리게 채도를 낮춘 색. 페이지(renderLessonHtml)·교실 화면이 같이 쓴다. */
export const LESSON_SECTION_COLOR: Record<LessonSectionKind, string> = {
  intro: '#d39a2c',
  concept: '#4f7cac',
  material: '#8a6fb3',
  video: '#cf5f4d',
  activity: '#5b9a4a',
  discussion: '#2f9e8f',
  practice: '#b07f2a',
  quiz: '#3d6a8c',
  wrapup: '#7a8a3a',
  homework: '#9a6a8a',
};

export interface LessonQuestion {
  q: string;
  /** 정답·예시 답(교사용 — 학생 화면에서 뺀다) */
  a?: string;
}
export interface LessonSection {
  kind: LessonSectionKind;
  title: string;
  /** 예상 시간(분) — 진행 모드 타이머 */
  minutes?: number;
  /** 본문: 빈 줄로 단락, "- " 로 시작하면 글머리 */
  body?: string;
  /** 순서가 있는 단계(활동 순서 등) */
  steps?: string[];
  questions?: LessonQuestion[];
  links?: { title: string; url: string }[];
  /** 퀴즈 학생 주소(쌤보드 /q/ 등) — 교사용은 QR, 학생용은 페이지 안에서 바로 푼다 */
  quiz_url?: string;
  /** 유튜브 영상(원하는 구간만 — 2026-11-30): 영상 id, 시작·끝(초) */
  video?: { id: string; start?: number; end?: number };
  /** 교사용 메모(학생 화면에서 뺀다) */
  teacher_note?: string;
  /** 자료에 없는 내용을 AI 가 보탰으면 true — 화면에 'AI 보충' 표시 */
  ai_added?: boolean;
  /** 출처(교과서 쪽수·자료 이름 등) */
  source?: string;
}
export interface LessonSpec {
  title: string;
  subject?: string;
  grade?: string;
  unit?: string;
  /** 차시(예: "3/8") */
  lesson_no?: string;
  minutes?: number;
  goals: string[];
  sections: LessonSection[];
}

export const LESSON_MAX_SECTIONS = 20;

/** 유튜브 주소(watch·youtu.be·shorts·embed·live) 또는 11자 id → id. 아니면 null */
export function youtubeId(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}
/** 시각 → 초: 83 · "83" · "1:23" · "01:02:03" · "1분 23초" */
export function toSeconds(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.round(v);
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const t = v.trim();
  if (/^\d+$/.test(t)) return Number(t);
  const c = t.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (c) return Number(c[1] ?? 0) * 3600 + Number(c[2]) * 60 + Number(c[3]);
  const k = t.match(/^(?:(\d+)\s*시간)?\s*(?:(\d+)\s*분)?\s*(?:(\d+)\s*초)?$/);
  if (k && (k[1] || k[2] || k[3])) return Number(k[1] ?? 0) * 3600 + Number(k[2] ?? 0) * 60 + Number(k[3] ?? 0);
  return undefined;
}
const mmss = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
export const LESSON_FREE_MAX = 200_000;
const HTTPS_RE = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#][^\s"'<>]*)?$/i;

const str = (v: unknown, max: number) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
        .trim()
        .slice(0, max)
    : '';

export function checkLessonSpec(input: unknown): { ok: true; spec: LessonSpec } | { ok: false; error: string } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const title = str(o.title, 120);
  if (!title) return { ok: false, error: '수업자료 제목(title)이 필요합니다.' };
  const goals = (Array.isArray(o.goals) ? o.goals : [])
    .map((g: unknown) => str(g, 300))
    .filter(Boolean)
    .slice(0, 6);
  const raw = Array.isArray(o.sections) ? o.sections : [];
  if (raw.length === 0) return { ok: false, error: 'sections(수업 내용)가 필요합니다.' };
  if (raw.length > LESSON_MAX_SECTIONS) return { ok: false, error: `구성은 ${LESSON_MAX_SECTIONS}개까지입니다.` };
  const sections: LessonSection[] = [];
  for (const r of raw) {
    const s = (r && typeof r === 'object' ? r : {}) as Record<string, any>;
    const kind = (LESSON_SECTION_KINDS as readonly string[]).includes(s.kind) ? (s.kind as LessonSectionKind) : 'activity';
    const links = (Array.isArray(s.links) ? s.links : []).slice(0, 10).map((l: any) => ({
      title: str(l?.title, 120) || str(l?.url, 120),
      url: str(l?.url, 2000),
    }));
    for (const l of links)
      if (!HTTPS_RE.test(l.url))
        return {
          ok: false,
          error: `링크는 https 주소만 됩니다: ${l.url.slice(0, 80)}`,
        };
    const quiz_url = str(s.quiz_url, 2000);
    // 'auto' = 같은 계획에서 만든 쌤보드 퀴즈의 주소를 적용할 때 넣는다(commands.service — 2026-11-30)
    if (quiz_url && quiz_url !== 'auto' && !HTTPS_RE.test(quiz_url) && !/^\/q\/[A-Za-z0-9_-]{8,64}$/.test(quiz_url))
      return {
        ok: false,
        error: "quiz_url 은 'auto'(같은 계획의 퀴즈)·https 주소·/q/<토큰> 이어야 합니다.",
      };
    // 유튜브(영상 구간): youtube 주소·id 와 start·end(초·"1:23"), 또는 video{id,start,end}
    const vraw = s.video && typeof s.video === 'object' ? s.video : s;
    let video: LessonSection['video'];
    if (vraw.youtube !== undefined || vraw.id !== undefined || s.video !== undefined) {
      const id = youtubeId(vraw.youtube ?? vraw.id ?? vraw.url);
      if (!id)
        return {
          ok: false,
          error: `유튜브 주소를 알아보지 못했습니다: ${String(vraw.youtube ?? vraw.id ?? vraw.url ?? '').slice(0, 80)}`,
        };
      const start = toSeconds(vraw.start);
      const end = toSeconds(vraw.end);
      if (start !== undefined && end !== undefined && end <= start) return { ok: false, error: '영상 끝 시각이 시작보다 빠릅니다.' };
      video = {
        id,
        ...(start !== undefined ? { start } : {}),
        ...(end !== undefined ? { end } : {}),
      };
    }
    sections.push({
      kind: video && kind === 'activity' && !LESSON_SECTION_KINDS.includes(s.kind) ? 'video' : kind,
      title: str(s.title, 120) || LESSON_SECTION_LABEL[kind],
      ...(Number.isFinite(s.minutes) && s.minutes > 0 ? { minutes: Math.min(120, Math.round(s.minutes)) } : {}),
      ...(str(s.body, 8000) ? { body: str(s.body, 8000) } : {}),
      ...(Array.isArray(s.steps) && s.steps.length
        ? {
            steps: s.steps
              .map((x: unknown) => str(x, 500))
              .filter(Boolean)
              .slice(0, 15),
          }
        : {}),
      ...(Array.isArray(s.questions) && s.questions.length
        ? {
            questions: s.questions
              .slice(0, 15)
              .map((q: any) => ({
                q: str(q?.q, 500),
                ...(str(q?.a, 500) ? { a: str(q?.a, 500) } : {}),
              }))
              .filter((q: LessonQuestion) => q.q),
          }
        : {}),
      ...(links.length ? { links } : {}),
      ...(quiz_url ? { quiz_url } : {}),
      ...(video ? { video } : {}),
      ...(str(s.teacher_note, 2000) ? { teacher_note: str(s.teacher_note, 2000) } : {}),
      ...(s.ai_added === true ? { ai_added: true } : {}),
      ...(str(s.source, 200) ? { source: str(s.source, 200) } : {}),
    });
  }
  return {
    ok: true,
    spec: {
      title,
      ...(str(o.subject, 40) ? { subject: str(o.subject, 40) } : {}),
      ...(str(o.grade, 20) ? { grade: str(o.grade, 20) } : {}),
      ...(str(o.unit, 80) ? { unit: str(o.unit, 80) } : {}),
      ...(str(o.lesson_no, 20) ? { lesson_no: str(o.lesson_no, 20) } : {}),
      ...(Number.isFinite(o.minutes) && o.minutes > 0 ? { minutes: Math.min(240, Math.round(o.minutes)) } : {}),
      goals,
      sections,
    },
  };
}

/** 자유 HTML 검사 — 격리 틀이 막더라도 저장 전에 한 번 더(바깥 주소·네트워크·이동·폼 보내기·다른 틀). 문제면 이유 */
export function checkFreeHtml(html: unknown): { ok: true; html: string } | { ok: false; error: string } {
  if (typeof html !== 'string' || !html.trim()) return { ok: false, error: 'html 이 비었습니다.' };
  if (html.length > LESSON_FREE_MAX)
    return {
      ok: false,
      error: `HTML 은 ${LESSON_FREE_MAX.toLocaleString()}자까지입니다.`,
    };
  const rules: [RegExp, string][] = [
    [/\b(?:https?:)?\/\/(?!www\.w3\.org\/)[a-z0-9.-]+\.[a-z]{2,}/i, '바깥 주소(http·https)를 쓸 수 없습니다 — 그림·글꼴·스크립트도 HTML 안에 넣으세요(data: 나 SVG).'],
    [/\b(fetch|XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection|sendBeacon|importScripts|Worker|SharedWorker|serviceWorker)\b/, '네트워크·일꾼 코드는 쓸 수 없습니다.'],
    [/\b(window\.open|location\s*[.=]|location\[|document\.domain|top\.|parent\.|opener)\b/, '다른 주소로 이동하거나 바깥 창을 건드리는 코드는 쓸 수 없습니다.'],
    [/<\s*(iframe|frame|object|embed|base|form|meta\s+http-equiv\s*=\s*["']?refresh)\b/i, 'iframe·object·embed·base·form·자동 이동은 쓸 수 없습니다.'],
    [/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/, '저장소·쿠키는 쓸 수 없습니다(수업자료는 그 자리에서만).'],
    [/\b(eval|Function)\s*\(/, 'eval·Function 은 쓸 수 없습니다.'],
    [/type\s*=\s*["']?password/i, '암호 입력 칸은 쓸 수 없습니다(수업자료에 로그인 화면은 필요 없음).'],
  ];
  for (const [re, why] of rules) if (re.test(html)) return { ok: false, error: why };
  return { ok: true, html };
}

/** 자유 HTML 을 띄울 때 함께 거는 보안 정책(틀 안 문서 첫머리 meta, 공개 페이지는 HTTP 머리글 + sandbox) */
/** 에이투지체 @font-face — 글꼴 파일 주소로(드라이브판: 서버가 없어 문서에 넣지 못함). 서버판은 view-frame.ts embeddedFontCss(data:) */
export function a2zFontCss(base: string): string {
  const b = base.endsWith('/') ? base : `${base}/`;
  const face = (file: string, weight: string) => `@font-face{font-family:'A2Z';font-style:normal;font-weight:${weight};font-display:swap;src:url('${b}${file}') format('woff2')}`;
  return face('a2z-400.woff2', '1 500') + face('a2z-500.woff2', '501 1000');
}

export const LESSON_FREE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'; webrtc 'block'";

/**
 * 자유 HTML 을 감싸는 겉 문서(2026-11-29 코덱스 방어 검토): 겉 문서의 frame-src 'self' 가 안쪽 틀이 바깥 주소로 가는 것(자기 틀 이동 포함)을 막는다
 * — 가짜 로그인 화면이 입력값을 주소에 실어 보내는 길을 끊는다. 겉 문서는 스크립트가 없고, 안쪽은 sandbox(다른 출처).
 */
export function freeWrapperHtml(title: string, rawUrl: string, selfUrl?: string): string {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;border:0;width:100%;height:100%}${QR_CORNER_CSS}</style></head><body><iframe src="${esc(rawUrl)}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${esc(title)}"></iframe>${selfUrl ? qrCorner(selfUrl) : ''}</body></html>`;
}

/**
 * 페이지 QR(2026-11-30 선생님 "링크를 주고 QR 도 자동으로"): 오른쪽 아래 모서리, 눌러서 접기(스크립트 없이 details).
 * 교실 TV 에 띄우면 학생이 찍어 자기 기기로 같은 페이지를 연다.
 */
const QR_CORNER_CSS =
  '.qrc{position:fixed;right:14px;bottom:14px;z-index:9;background:#fff;border:1px solid #dce3ce;border-radius:12px;padding:8px 10px;box-shadow:0 4px 16px rgba(0,0,0,.12);font:13px system-ui,sans-serif;color:#3e481d}.qrc summary{cursor:pointer;list-style:none;text-align:center;font-weight:600}.qrc summary::-webkit-details-marker{display:none}.qrc svg{display:block;width:150px;height:150px;margin-top:6px}.qrc p{margin:4px 0 0;max-width:150px;word-break:break-all;font-size:11px;color:#5a6b2a}@media print{.qrc{display:none}}';
function qrCorner(url: string): string {
  return `<details class="qrc" open><summary>📱 이 페이지 QR</summary>${qrSvg(url)}<p>${esc(url.replace(/^https?:\/\//, ''))}</p></details>`;
}
export const FREE_WRAPPER_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; base-uri 'none'; form-action 'none'";

/** 자유 HTML 에 보안 정책 meta 와 쌤보드 글꼴을 맨 앞에 넣는다(AI 가 쓴 정책이 있어도 둘 다 지켜져 더 좁아질 뿐) */
export function wrapFreeHtml(html: string, fontCss = ''): string {
  // 쌤보드 글꼴을 넣어 두고 기본 글꼴로(AI 가 쓴 font-family 가 있으면 그것이 이김 — :where 는 가장 약함)
  const font = `<style>${fontCss}:where(html){font-family:'A2Z','Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif;font-synthesis-weight:none}</style>`;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${LESSON_FREE_CSP}"><meta name="referrer" content="no-referrer">${font}`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}${meta}`);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">${meta}<meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${html}</body></html>`;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 본문: 빈 줄로 단락, "- " 글머리 */
function bodyHtml(body: string): string {
  return body
    .split(/\n{2,}/)
    .map((chunk) => {
      const lines = chunk
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length && lines.every((l) => /^[-•*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${esc(l.replace(/^[-•*]\s+/, ''))}</li>`).join('')}</ul>`;
      return `<p>${lines.map(esc).join('<br>')}</p>`;
    })
    .join('');
}

function qrSvg(url: string): string {
  const grid = qrMatrix(url);
  if (!grid) return '';
  const { size, d } = qrSvgPath(grid);
  return `<svg class="qr" viewBox="-2 -2 ${size + 4} ${size + 4}" role="img" aria-label="QR 코드"><rect x="-2" y="-2" width="${size + 4}" height="${size + 4}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
}

/** QR 을 누르면 화면 가득 크게(2026-11-30 선생님 "퀴즈 QR 은 누르면 확대") — 스크립트 없이 details, 다시 누르면 닫힘 */
function qrZoom(url: string): string {
  const grid = qrMatrix(url);
  if (!grid) return '';
  const { size, d } = qrSvgPath(grid);
  const svg = (cls: string) =>
    `<svg class="${cls}" viewBox="-2 -2 ${size + 4} ${size + 4}" role="img" aria-label="QR 코드"><rect x="-2" y="-2" width="${size + 4}" height="${size + 4}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
  return `<details class="qz"><summary title="눌러서 크게 보기">${svg('sm')}<span class="zoom">🔍 크게</span><span class="big">${svg('')}<b>${esc(url)}</b><small>아무 데나 누르면 닫혀요</small></span></summary></details>`;
}

/*
 * 수업자료 디자인(2026-11-30 선생님 "수업자료의 글자체와 디자인을 쌤보드와 같게"): 글꼴 에이투지체(A2Z — 문서 안에 넣음, view-frame.ts 와 같은 방법),
 * 색·모서리는 쌤보드 화면의 Astryx 말차 테마(apps/web/src/styles.css @theme) — 바꾸면 함께 바꾼다. 모서리 역할: 칩 6 · 부품 10 · 카드 12 · 창 24.
 */
const LESSON_CSS = `
:root{--ground:#f0f0e0;--card:#fff;--line:#dce3ce;--rule:#e9eddd;--ink:#3e481d;--sub:#5a6b2a;--tag:#e8ebd6;--bar:#a8bf6a}
*{box-sizing:border-box}html{font-size:18px}
body{margin:0;background:var(--ground);color:var(--ink);font-family:'A2Z','Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif;font-synthesis-weight:none;line-height:1.7;word-break:keep-all;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased}
main{max-width:900px;margin:0 auto;padding:28px 16px 48px}
.head{background:var(--ink);color:#fff;border-radius:24px;padding:26px 28px 22px;margin-bottom:16px}
.head .meta{opacity:.8;font-size:.9rem;margin:0 0 6px}.head h1{margin:0;font-size:1.8rem;line-height:1.3;font-weight:500}
.goals{background:var(--card);border:1px solid var(--line);border-left:6px solid var(--bar);border-radius:12px;padding:14px 18px;margin:0 0 16px}.goals b{display:block;margin-bottom:4px;font-weight:500}
.goals ul{margin:0;padding-left:1.2em}
.sec{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:0 0 14px;page-break-inside:avoid}
.sec h2{display:flex;align-items:center;gap:8px;font-size:1.3rem;font-weight:500;margin:0 0 8px}.sec h2 .k{font-size:.78rem;color:var(--sub);background:var(--tag);border-radius:6px;padding:2px 9px}
.sec h2 .t{margin-left:auto;font-size:.85rem;color:var(--sub)}
.sec p{margin:0 0 10px}.sec ul,.sec ol{margin:0 0 10px;padding-left:1.4em}.sec li{margin:2px 0}
.steps li{margin:6px 0;padding-left:4px}.steps li::marker{color:var(--sub);font-weight:500}.qs li{margin:8px 0}.qs .a{display:block;color:#7a5b00;font-size:.92rem;margin-top:2px}
.links a{color:var(--ink);font-weight:500;text-decoration-color:var(--bar);text-underline-offset:3px}.quiz{display:flex;gap:16px;align-items:center}.quiz .qr{width:140px;height:140px;flex:none;border-radius:10px}
.vid{position:relative;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:#000;margin:6px 0}.vid iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.quizframe{display:block;width:100%;height:640px;border:1px solid var(--line);border-radius:10px;background:#f0f0e0}
.note{background:var(--rule);border-left:4px solid var(--bar);border-radius:10px;padding:8px 12px;font-size:.9rem;margin-top:8px}
.ai{display:inline-block;font-size:.72rem;color:#8a5a00;background:#fff3cd;border-radius:6px;padding:1px 6px;margin-left:6px}
.src{color:var(--sub);font-size:.8rem;margin-top:4px}
footer{text-align:center;color:var(--sub);font-size:.8rem;margin-top:18px}
.wrap{display:grid;grid-template-columns:300px minmax(0,1fr);gap:24px;max-width:1360px;margin:0 auto;padding:22px 18px 40px}
.side{position:sticky;top:22px;align-self:start;max-height:calc(100vh - 44px);overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding-bottom:4px}
.side .head{padding:20px 20px 18px;margin:0;border-radius:20px;box-shadow:0 6px 18px rgba(62,72,29,.18)}.side .head h1{font-size:1.2rem;line-height:1.35}.side .head .tot{display:inline-block;margin-top:10px;font-size:.78rem;background:rgba(255,255,255,.16);border-radius:999px;padding:2px 10px}
.side .lbl{margin:2px 6px 0;font-size:.75rem;font-weight:500;color:var(--sub);letter-spacing:.04em}
.side nav ol{list-style:none;margin:0;padding:0;position:relative}.side nav ol::before{content:"";position:absolute;left:25px;top:22px;bottom:22px;width:2px;background:var(--line)}
.side nav a{position:relative;display:flex;align-items:center;gap:12px;padding:8px 10px;border-radius:16px;color:var(--ink);text-decoration:none;line-height:1.3;margin-bottom:2px;transition:background .15s}
.side nav a:hover{background:var(--tag)}
.side nav .dot{position:relative;z-index:1;flex:none;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:.85rem;font-weight:500;background:var(--card);border:2px solid var(--c,var(--line));color:var(--c,var(--sub))}
.side nav .tx{min-width:0;flex:1}.side nav .tt{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:.92rem}.side nav .sb{display:block;font-size:.74rem;color:var(--sub);margin-top:1px}
.side .qrbox{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px;text-align:center;font-size:.8rem;color:var(--sub)}.side .qrbox b{display:block;color:var(--ink);font-weight:500;margin-bottom:6px}.side .qrbox .u{margin:6px 0 0;word-break:break-all;font-size:.7rem}
.qz{display:inline-block}.qz summary{list-style:none;cursor:zoom-in;position:relative;display:inline-block}.qz summary::-webkit-details-marker{display:none}
.qz .sm{display:block;width:150px;height:150px;border-radius:10px}.quiz .qz .sm{width:200px;height:200px}.qz .zoom{position:absolute;right:6px;bottom:6px;background:rgba(62,72,29,.85);color:#fff;font-size:.7rem;border-radius:999px;padding:1px 8px}
.qz .big{display:none}.qz[open] summary{position:fixed;inset:0;z-index:50;background:rgba(36,42,16,.9);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;cursor:zoom-out}
.qz[open] .sm,.qz[open] .zoom{display:none}.qz[open] .big{display:flex;flex-direction:column;align-items:center;gap:12px;color:#fff;text-align:center}
.qz .big svg{width:min(74vh,86vw);height:min(74vh,86vw);background:#fff;padding:2vmin;border-radius:24px}.qz .big b{font-size:clamp(1rem,2.2vw,1.6rem);font-weight:500;word-break:break-all;max-width:86vw}.qz .big small{opacity:.7}
.wrap>main{max-width:none;margin:0;padding:0;min-width:0}
.pane{display:none;scroll-margin-top:22px}.pane:target{display:block}.wrap>main:not(:has(.pane:target)) .pane:first-of-type{display:block}
.pane .sec{margin:0;min-height:calc(100vh - 150px);border-radius:24px;padding:26px 30px;box-shadow:0 2px 10px rgba(62,72,29,.06)}
.eyebrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:6px}.chip{display:inline-block;border-radius:999px;padding:3px 12px;font-size:.8rem;font-weight:500;color:#fff;background:var(--c,var(--ink))}.chip.lt{background:var(--tag);color:var(--sub);font-weight:400}
.pane .sec h2{display:block;font-size:1.75rem;line-height:1.3;margin:0 0 16px}
.pane .sec .bd{font-size:1.08rem}
.pane .steps{list-style:none;counter-reset:st;padding:0;margin:14px 0}.pane .steps li{counter-increment:st;display:flex;gap:12px;align-items:flex-start;margin:0 0 12px;padding:12px 14px;border:1px solid var(--rule);border-radius:14px;background:#fcfdf8}
.pane .steps li::before{content:counter(st);flex:none;width:1.9em;height:1.9em;border-radius:50%;background:var(--c,var(--ink));color:#fff;display:flex;align-items:center;justify-content:center;font-size:.85rem;font-weight:500;margin-top:.1em}
.pane .qs{padding-left:1.3em}.pane .qs li{margin:10px 0}.pane .qs li::marker{color:var(--c,var(--sub));font-weight:500}
.ov .hero{background:var(--ink);color:#fff;border-radius:20px;padding:24px 26px;margin-bottom:18px}.ov .hero p{margin:0 0 4px;opacity:.78;font-size:.9rem}.ov .hero h2{color:#fff;margin:0;font-size:2rem}
.ov h3{font-size:1rem;font-weight:500;color:var(--sub);margin:22px 0 10px}
.ov .gl{list-style:none;padding:0;margin:0}.ov .gl li{display:flex;gap:12px;align-items:flex-start;font-size:1.3rem;line-height:1.45;margin:0 0 8px}.ov .gl li::before{content:"";flex:none;width:10px;height:10px;border-radius:50%;background:var(--bar);margin-top:.6em}
.flow{display:flex;height:16px;border-radius:999px;overflow:hidden;background:var(--rule);margin:0 0 14px}.flow span{display:block;border-right:2px solid var(--card)}.flow span:last-child{border-right:0}
.ov .fl{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}
.fl a{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--rule);border-radius:14px;color:var(--ink);text-decoration:none;font-size:.95rem;line-height:1.3}.fl a:hover{border-color:var(--bar);background:#fcfdf8}
.fl .dot{flex:none;width:28px;height:28px;border-radius:50%;background:var(--c);color:#fff;display:flex;align-items:center;justify-content:center;font-size:.8rem;font-weight:500}.fl .t{flex:1;min-width:0}.fl .m{flex:none;font-size:.78rem;color:var(--sub)}
.go{display:flex;justify-content:space-between;gap:10px;margin-top:16px}.go a{display:inline-flex;align-items:center;gap:6px;max-width:48%;padding:10px 18px;border-radius:999px;background:var(--card);border:1px solid var(--line);color:var(--ink);text-decoration:none;font-size:.92rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.go a.next{background:var(--ink);color:#fff;border-color:var(--ink);margin-left:auto;box-shadow:0 4px 12px rgba(62,72,29,.2)}
@media (max-width:820px){.wrap{display:block;padding:14px 12px 30px}.side{position:static;max-height:none;margin-bottom:12px}.side nav ol{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px}.side nav ol::before{display:none}.side nav a{flex:none;background:var(--card);border:1px solid var(--line)}.side nav .sb{display:none}.side nav .tx{flex:none}.side nav .tt{-webkit-line-clamp:1;max-width:9em;white-space:nowrap;text-overflow:ellipsis}.side .qrbox{display:none}.pane .sec{min-height:0;padding:20px}.ov .hero h2{font-size:1.5rem}}
@media print{body{background:#fff}main{padding:0}.head,.chip,.dot,.flow span,.ov .hero{-webkit-print-color-adjust:exact;print-color-adjust:exact}.wrap{display:block}.side nav,.side .lbl,.side .qrbox,.go{display:none}.pane{display:block!important;margin-bottom:12px}.pane .sec{min-height:0;box-shadow:none}}
`;

/**
 * 틀 방식 수업자료 → HTML 한 장(스크립트 없음). view: teacher(정답·메모 보임) / student(뺌).
 * quizBase 는 /q/ 상대 주소를 QR 로 그릴 때 앞에 붙일 서버 주소. fontCss 는 에이투지체 @font-face(서버는 data: 로 넣고, 드라이브판은 주소로).
 */
export function renderLessonHtml(spec: LessonSpec, view: 'teacher' | 'student', quizBase = '', fontCss = '', selfUrl?: string): string {
  const meta = [spec.subject, spec.grade, spec.unit, spec.lesson_no && `${spec.lesson_no}차시`, spec.minutes && `${spec.minutes}분`].filter(Boolean).join(' · ');
  // 영상 자리(아직 영상 없음)는 학생용에서 뺀다 — 찾기 링크·빈 칸이 학생에게 보이지 않게
  const shown = spec.sections.filter((s) => !(view === 'student' && s.kind === 'video' && !s.video));
  const panes = shown.map((s) => {
    const parts: string[] = [];
    if (s.body) parts.push(bodyHtml(s.body));
    if (s.steps?.length) parts.push(`<ol class="steps">${s.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`);
    if (s.questions?.length)
      parts.push(`<ol class="qs">${s.questions.map((q) => `<li>${esc(q.q)}${view === 'teacher' && q.a ? `<span class="a">예시 답: ${esc(q.a)}</span>` : ''}</li>`).join('')}</ol>`);
    if (s.links?.length) parts.push(`<ul class="links">${s.links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title)}</a></li>`).join('')}</ul>`);
    // 영상 자리(주소를 아직 못 받음) — 교사용에만 알림, 학생용은 찾기 링크도 숨김
    if (s.kind === 'video' && !s.video && view === 'teacher')
      parts.push('<div class="note">🎬 영상 자리예요 — 쌤보드 수업자료 창의 [영상 넣기]에 유튜브 주소와 구간을 넣으면 여기에 영상이 들어가요.</div>');
    if (s.video) {
      // 원하는 구간만(start·end), 개인정보 보호 모드 주소. 유튜브는 보낸 곳 주소가 없으면 재생을 거절해 이 틀만 보낸 곳을 알린다
      const v = s.video;
      const q = [v.start ? `start=${v.start}` : '', v.end ? `end=${v.end}` : '', 'rel=0'].filter(Boolean).join('&');
      const span = v.start || v.end ? ` · ${mmss(v.start ?? 0)}~${v.end ? mmss(v.end) : '끝'}` : '';
      parts.push(
        `<div class="vid"><iframe src="https://www.youtube-nocookie.com/embed/${v.id}?${q}" title="${esc(s.title)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>` +
          `<p class="src">유튜브 영상${span} · <a href="https://www.youtube.com/watch?v=${v.id}${v.start ? `&t=${v.start}s` : ''}" target="_blank" rel="noopener noreferrer">유튜브에서 열기</a></p>`,
      );
    }
    if (s.quiz_url) {
      const full = s.quiz_url.startsWith('/') ? `${quizBase}${s.quiz_url}` : s.quiz_url;
      // 학생용(링크)은 페이지 안에서 바로 푼다(쌤보드 퀴즈 — 명단 입장·결과 저장), 교사용(교실 TV)은 QR
      if (view === 'student' && s.quiz_url.startsWith('/q/'))
        parts.push(
          `<iframe class="quizframe" src="${esc(full)}" title="${esc(s.title)}" loading="lazy"></iframe><p class="src">안 보이면 <a href="${esc(full)}" target="_blank" rel="noopener">새 창으로 풀기</a></p>`,
        );
      else parts.push(`<div class="quiz">${qrZoom(full)}<p>휴대폰으로 QR 을 찍거나 주소로 들어와 답해요.<br><b>${esc(full)}</b><br><small>QR 을 누르면 화면 가득 커져요</small></p></div>`);
    }
    if (view === 'teacher' && s.teacher_note) parts.push(`<div class="note">교사 메모: ${esc(s.teacher_note)}</div>`);
    if (s.source) parts.push(`<div class="src">출처: ${esc(s.source)}</div>`);
    return { s, html: parts.join('') };
  });
  /*
   * 왼쪽 과정 메뉴 + 오른쪽 내용(2026-11-30 선생님 "앞으로만 넘기면 돌아오기 불편 — 왼쪽에 수업 과정, 오른쪽에 그 내용"),
   * 같은 날 다듬기("더 예쁘게"): 번호 타임라인·종류 색·시작은 수업 개요(목표·수업 흐름 막대·단계 목록)·QR 은 왼쪽 아래 카드(누르면 크게).
   * 스크립트 없이(이 페이지는 스크립트를 막는다) 주소의 #표시(:target)로 고른 단계만 보이고, 고른 메뉴는 :has() 로 칠한다.
   * 좁은 화면은 메뉴가 위쪽 가로 줄, 인쇄는 모든 단계를 차례로.
   */
  const total = spec.minutes || shown.reduce((a, s) => a + (s.minutes ?? 0), 0);
  const metaNoMin = [spec.subject, spec.grade, spec.unit, spec.lesson_no && `${spec.lesson_no}차시`].filter(Boolean).join(' · ');
  const items = [
    { id: 's0', dot: '★', title: '수업 개요', sub: '오늘의 목표·흐름', color: '' },
    ...shown.map((s, n) => ({
      id: `s${n + 1}`,
      dot: String(n + 1),
      title: s.title,
      sub: `${LESSON_SECTION_LABEL[s.kind]}${s.minutes ? ` · ${s.minutes}분` : ''}`,
      color: LESSON_SECTION_COLOR[s.kind],
    })),
  ];
  const go = (n: number) =>
    `<div class="go">${n > 0 ? `<a href="#${items[n - 1].id}">← ${esc(items[n - 1].title)}</a>` : ''}${n < items.length - 1 ? `<a class="next" href="#${items[n + 1].id}">다음: ${esc(items[n + 1].title)} →</a>` : ''}</div>`;
  const overview =
    `<section class="sec ov"><div class="hero">${metaNoMin ? `<p>${esc(metaNoMin)}${total ? ` · ${total}분` : ''}</p>` : ''}<h2>${esc(spec.title)}</h2></div>` +
    `<h3>🎯 오늘의 목표</h3>${spec.goals.length ? `<ul class="gl">${spec.goals.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : '<p>왼쪽 수업 과정에서 단계를 골라 진행해요.</p>'}` +
    `<h3>수업 흐름${total ? ` · ${total}분` : ''}</h3>` +
    (total
      ? `<div class="flow" aria-hidden="true">${shown.map((s) => (s.minutes ? `<span style="flex-grow:${s.minutes};background:${LESSON_SECTION_COLOR[s.kind]}" title="${esc(s.title)} ${s.minutes}분"></span>` : '')).join('')}</div>`
      : '') +
    `<ol class="fl">${shown.map((s, n) => `<li><a href="#s${n + 1}" style="--c:${LESSON_SECTION_COLOR[s.kind]}"><span class="dot">${n + 1}</span><span class="t">${esc(s.title)}</span><span class="m">${LESSON_SECTION_LABEL[s.kind]}${s.minutes ? ` · ${s.minutes}분` : ''}</span></a></li>`).join('')}</ol></section>`;
  const steps = panes.map(
    ({ s, html }, n) =>
      `<section class="sec" style="--c:${LESSON_SECTION_COLOR[s.kind]}"><div class="eyebrow"><span class="chip">${n + 1} / ${panes.length} · ${LESSON_SECTION_LABEL[s.kind]}</span>${s.minutes ? `<span class="chip lt">${s.minutes}분</span>` : ''}${s.ai_added ? '<span class="ai">AI 보충</span>' : ''}</div><h2>${esc(s.title)}</h2><div class="bd">${html}</div></section>`,
  );
  const bodies = [overview, ...steps];
  const nav = items
    .map(
      (it) =>
        `<li><a href="#${it.id}"${it.color ? ` style="--c:${it.color}"` : ''}><span class="dot">${it.dot}</span><span class="tx"><span class="tt">${esc(it.title)}</span><span class="sb">${esc(it.sub)}</span></span></a></li>`,
    )
    .join('');
  const on = (sel: string) => items.map((it) => `.wrap:has(#${it.id}:target) .side a[href="#${it.id}"]${sel}`).join(',') + `,.wrap:not(:has(.pane:target)) .side a[href="#s0"]${sel}`;
  const current = `${on('')}{background:var(--ink);color:#fff;box-shadow:0 4px 12px rgba(62,72,29,.22)}${on(' .dot')}{background:#fff;border-color:#fff;color:var(--ink)}${on(' .sb')}{color:rgba(255,255,255,.75)}`;
  const content = bodies.map((b, n) => `<div class="pane" id="${items[n].id}">${b}${go(n)}</div>`).join('');
  const qrBox = selfUrl ? `<div class="qrbox"><b>📱 이 페이지 QR</b>${qrZoom(selfUrl)}<p class="u">${esc(selfUrl.replace(/^https?:\/\//, ''))}</p></div>` : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="strict-origin"><title>${esc(spec.title)}</title><style>${fontCss}${LESSON_CSS}${current}</style></head><body><div class="wrap"><aside class="side"><header class="head">${meta ? `<p class="meta">${esc(metaNoMin)}</p>` : ''}<h1>${esc(spec.title)}</h1>${total ? `<span class="tot">⏱ ${total}분 · ${shown.length}단계</span>` : ''}</header><p class="lbl">수업 과정</p><nav aria-label="수업 과정"><ol>${nav}</ol></nav>${qrBox}</aside><main>${content}<footer>쌤보드 수업자료${view === 'teacher' ? ' · 교사용(정답·메모 포함)' : ''}</footer></main></div></body></html>`;
}

export interface LessonDto {
  id: string;
  title: string;
  mode: 'template' | 'free';
  spec: LessonSpec | null;
  subject: string;
  grade: string;
  unit: string;
  lesson_no: string;
  /** 학생 링크(게시했으면) */
  publish_url: string | null;
  publish_expires: string | null;
  /** 초안이 게시본과 다른가 */
  changed: boolean;
  updated_at: string;
  /** 만든 날(보관함을 날짜별로) */
  created_at: string;
}
