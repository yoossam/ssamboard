/*
 * AI 자동 처리·오늘의 제안함(2026-11-29 세 모델 합의 — docs/AI_AUTONOMY_2026-11-29.md).
 * ① 바로 처리: 사용자가 말로 시킨 작고 되돌릴 수 있는 쌤보드 안 일은 승인 없이 반영(갈래별 켜기/끄기, 하루 한도, 기록·되돌리기).
 *    첨부·공문·바깥 자료를 읽은 차례에는 바로 처리하지 않는다(그 안의 글이 AI 를 움직이지 못하게).
 * 제안함: 규칙(AI 비용 0 — 행사 1주 전·되풀이)과 공문 도착 요약이 만든 제안. 담으면 AI 와 같은 검사(prepare)를 거쳐 반영.
 */
export const AUTO_GROUPS = ['tasks', 'notes', 'records', 'pages', 'lessons', 'memory'] as const;
export type AutoGroup = (typeof AUTO_GROUPS)[number];
export const AUTO_GROUP_LABEL: Record<AutoGroup, string> = {
  tasks: '할 일·일정 넣기',
  notes: '꾸미기·메뉴 순서',
  records: '사업 기록·공문 요약',
  pages: '안내 페이지 초안',
  lessons: '수업자료 만들기·고치기',
  memory: 'AI 기억(지금은 늘 승인)',
};
export interface AutoPrefs {
  /** 갈래별 바로 처리 */
  apply: Record<AutoGroup, boolean>;
  /** 규칙 제안(행사 1주 전·되풀이) */
  suggest: boolean;
  /** 공문 도착 때 AI 요약 초안(교사 AI 열쇠·비용) — 기본 끔 */
  doc_summary: boolean;
  /** 자료실(업무·수업)에 올린 파일을 AI 가 보고 분류·요약, 그림·스캔본은 글자도(하루 40건) — 기본 켬 */
  ref_classify: boolean;
  /** AI 가 쓰지 않을 기능(capabilities.ts 의 id) — 설정 → AI 기능에서 끈 것 */
  disabled: string[];
}
export const DEFAULT_AUTO_PREFS: AutoPrefs = {
  apply: { tasks: true, notes: true, records: true, pages: true, lessons: true, memory: true },
  suggest: true,
  doc_summary: false,
  ref_classify: true,
  disabled: [],
};
/** 하루에 바로 처리하는 계획 수 상한(넘으면 승인으로) */
export const AUTO_DAILY_MAX = 30;
/** 한 계획의 단계가 이보다 많으면 바로 처리하지 않는다 */
export const AUTO_MAX_STEPS = 5;
/** 하루 공문 자동 요약 상한 */
export const DOC_SUMMARY_DAILY_MAX = 20;

export function readAutoPrefs(v: unknown): AutoPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, any>;
  const apply = { ...DEFAULT_AUTO_PREFS.apply };
  for (const g of AUTO_GROUPS) if (typeof o.apply?.[g] === 'boolean') apply[g] = o.apply[g];
  const disabled = Array.isArray(o.disabled) ? o.disabled.filter((x: unknown): x is string => typeof x === 'string' && /^[a-z_]{2,30}$/.test(x)).slice(0, 50) : [];
  return { apply, suggest: typeof o.suggest === 'boolean' ? o.suggest : DEFAULT_AUTO_PREFS.suggest, doc_summary: o.doc_summary === true, ref_classify: o.ref_classify !== false, disabled };
}

/** 입력 칸이 이 목록 안에만 있나 */
const only = (input: Record<string, any>, keys: string[]) => Object.keys(input).every((k) => keys.includes(k) || input[k] === undefined);

/**
 * 이 단계가 어느 갈래의 바로 처리인가(아니면 null = 승인). 도구 이름이 아니라 '바꾸는 칸'으로 정한다(코덱스 방어 검토).
 * 새로 넣기만 바로 — 완료·마감·일정 옮기기·자리 옮기기·기억은 승인.
 */
export function autoGroupOf(tool: string, input: Record<string, any>): AutoGroup | null {
  switch (tool) {
    case 'add_task':
    case 'add_event':
      return 'tasks';
    case 'update_block':
      return only(input, ['id', 'title', 'color', 'title_color']) ? 'notes' : null;
    case 'update_menu':
      return only(input, ['id', 'pinned', 'index']) ? 'notes' : null;
    case 'add_project_log':
      return 'records';
    case 'update_doc':
      // 요약 저장만 바로 — 상태·마감은 승인
      return only(input, ['id', 'summary']) ? 'records' : null;
    case 'update_page':
      return 'pages';
    // 수업자료 초안 만들기·고치기(쌤보드 안, 되돌림) — 학생 게시(publish_lesson)는 승인
    case 'create_lesson':
    case 'update_lesson':
      return 'lessons';
    default:
      // update_task·update_event(완료·마감·옮기기), remember·forget(오래 남는 지시) 등은 승인
      return null;
  }
}

export type SuggestionKind = 'event_prep' | 'recurring' | 'doc';
export interface SuggestionDto {
  id: string;
  kind: SuggestionKind;
  title: string;
  detail: string;
  /** 담으면 할 일(도구 이름과 입력) — 담을 때 AI 와 같은 검사를 다시 거친다 */
  calls: { tool: string; input: Record<string, unknown> }[];
  created_at: string;
}
export const SUGGESTION_KIND_LABEL: Record<SuggestionKind, string> = { event_prep: '행사 준비', recurring: '되풀이', doc: '공문' };
