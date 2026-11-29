/*
 * 자료실(2026-11-29 선생님 "PDF·이미지를 화면에 끌어오면 자동 분류해서 활용" → "업무·수업 모두 똑같이, 올린 자료로 바로 문서 작업·정리·기록").
 * 보드에 끌어다 놓거나 붙여넣으면 저장하고, 파일 이름 규칙으로 바로 나눈 뒤(AI 비용 0) 켜 두면 AI 가 내용을 보고 다시 나누고 요약한다.
 * 글은 쪽마다 저장한다(글 검색형 — AI 는 find_materials 로 핵심어를 바꿔 가며 찾고 read_material 로 찾은 쪽만 읽는다). 공문함 붙임도 같은 검색에 든다.
 */
export const REF_KINDS = ['textbook', 'worksheet', 'plan', 'form', 'photo', 'slides', 'reference', 'other'] as const;
export type RefKind = (typeof REF_KINDS)[number];
export const REF_KIND_LABEL: Record<RefKind, string> = {
  textbook: '교과서·지도서',
  worksheet: '활동지·학습지',
  plan: '계획서·보고서',
  form: '양식·서식',
  photo: '사진·그림',
  slides: '발표 자료',
  reference: '참고 자료',
  other: '기타',
};
export type RefArea = 'work' | 'class';
export const REF_AREA_LABEL: Record<RefArea, string> = { work: '업무', class: '수업' };
export const SUBJECTS = ['국어', '수학', '사회', '과학', '영어', '도덕', '실과', '음악', '미술', '체육', '창체', '정보', '통합'] as const;

export interface RefDto {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: RefKind;
  subject: string;
  grade: string;
  unit: string;
  /** AI 요약(두 줄) — 없으면 빈 글 */
  summary: string;
  keywords: string[];
  /** 어느 보드에서 올렸나(검색은 둘 다) */
  area: RefArea;
  /** 글을 뽑은 쪽 수(0 이면 그림·스캔본 — AI 분류 때 그림 속 글자를 읽는다) */
  pages: number;
  /** 글자를 뽑았나 */
  has_text: boolean;
  /** 원본이 내 구글 드라이브 폴더에 있나(드라이브판) */
  in_drive: boolean;
  /** AI 가 분류했나(아니면 파일 이름 규칙만) */
  ai: boolean;
  /** 원본을 받을 수 있나(드라이브판은 새로 고치면 사라짐) */
  available: boolean;
  created_at: string;
}

export const REF_ACCEPT = /\.(pdf|png|jpe?g|gif|webp|hwp|hwpx|docx|pptx|xlsx|txt|md)$/i;
export const REF_MAX_FILES = 10;
/**
 * 파일 하나 상한(2026-11-29 선생님 "교과서 PDF 는 150MB 가 넘는다 — 제한을 없애자"). 앞단 Cloudflare 가 요청 하나를 100MB 까지만 받아서
 * 서버판은 20MB 조각으로 나눠 올리고 서버가 합친다(REF_CHUNK_BYTES). 1GB 는 안전장치일 뿐.
 */
export const REF_MAX_BYTES = 1024 * 1024 * 1024;
export const REF_CHUNK_BYTES = 20 * 1024 * 1024;
/** 드라이브판(이 탭 메모리를 거쳐 내 드라이브로) 상한 */
export const REF_MAX_BYTES_LOCAL = 300 * 1024 * 1024;
/** 하루 AI 분류 상한 */
export const REF_CLASSIFY_DAILY_MAX = 40;

/** 파일 이름·형식만으로 먼저 나눈다(AI 비용 0) */
export function classifyByName(name: string, mime = ''): { kind: RefKind; subject: string; grade: string; unit: string } {
  const n = name.replace(/\.[^.]+$/, '');
  const subject = SUBJECTS.find((s) => n.includes(s)) ?? '';
  const g = n.match(/([1-6])\s*학년/) ?? n.match(/(?:^|[^0-9])([1-6])-[12](?:[^0-9]|$)/);
  const u = n.match(/([0-9]{1,2})\s*단원/);
  const ext = (name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase();
  const kind: RefKind = /교과서|지도서|교사용|전자저작물/.test(n)
    ? 'textbook'
    : /활동지|학습지|워크시트|평가지|문제지/.test(n)
      ? 'worksheet'
      : /계획|보고서|결과|운영안|추진/.test(n)
        ? 'plan'
        : /양식|서식|신청서|동의서|확인서/.test(n)
          ? 'form'
          : /^image\//.test(mime) || ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)
            ? 'photo'
            : ext === 'pptx' || /발표|슬라이드|ppt/i.test(n)
              ? 'slides'
              : ext === 'pdf' || ext === 'hwp' || ext === 'hwpx' || ext === 'docx'
                ? 'reference'
                : 'other';
  return { kind, subject, grade: g ? `${g[1]}학년` : '', unit: u ? `${u[1]}단원` : '' };
}

/** AI 가 쓰는 자료 주소 — 자료실 "ref:<id>", 공문 붙임 "doc:<id>" */
export type MaterialRef = `ref:${string}` | `doc:${string}`;
/** 공문 붙임처럼 쪽이 없는 긴 글을 나누는 크기(글자) */
export const MATERIAL_PART_CHARS = 1500;
/** 긴 글을 쪽(부분)으로 */
export function splitParts(text: string, size = MATERIAL_PART_CHARS): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > 0) {
    if (rest.length <= size) {
      out.push(rest);
      break;
    }
    // 문단·줄 끝에서 자른다
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = size;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return out;
}

/** 검색어를 낱말로(2글자 이상, 6개까지) */
export function searchTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .split(/[\s,·]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ].slice(0, 6);
}

/** 한 쪽의 점수 — 낱말이 나온 횟수(낱말마다 5번까지) + 서로 다른 낱말 수 가산 */
export function pageScore(text: string, terms: string[]): number {
  let score = 0;
  let distinct = 0;
  for (const t of terms) {
    let n = 0;
    for (let i = text.indexOf(t); i >= 0 && n < 5; i = text.indexOf(t, i + t.length)) n++;
    if (n > 0) distinct++;
    score += n;
  }
  return score + distinct * 3;
}

/** 처음 걸린 낱말 둘레 글 */
export function snippetOf(text: string, terms: string[], width = 160): string {
  const at = Math.min(...terms.map((t) => text.indexOf(t)).filter((i) => i >= 0), text.length);
  const from = Math.max(0, (at === text.length ? 0 : at) - width / 2);
  return (from > 0 ? '…' : '') + text.slice(from, from + width).replace(/\s+/g, ' ') + (from + width < text.length ? '…' : '');
}
