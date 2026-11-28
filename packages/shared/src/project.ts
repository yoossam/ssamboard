/*
 * 사업 카드(2026-11-29 학교 업무 흐름 ②, 세 모델 합의 D): 학교에서 운영하는 사업 하나 = 계획에서 뽑은 항목(근거 문장과 함께) + 진행 기록.
 * 보고서는 이 기록만 근거로 AI 가 초안을 쓰고, 없는 수치는 [확인 필요]로 남긴다. 예산은 계획 금액만(집행·정산은 하지 않음).
 */
export interface ProjectField {
  label: string;
  value: string;
  /** 계획서에서 이 값을 뽑은 근거 문장(사람이 확인) */
  evidence?: string;
}
export interface ProjectLogDto {
  id: string;
  /** 한 날짜(YYYY-MM-DD) */
  on: string;
  text: string;
  created_at: string;
}
export interface ProjectDto {
  id: string;
  name: string;
  summary: string;
  fields: ProjectField[];
  status: 'active' | 'done';
  logs: ProjectLogDto[];
  updated_at: string;
}

export const PROJECT_FIELDS_MAX = 30;
export const PROJECT_LOG_MAX = 4000;

export function checkProjectFields(input: unknown): { ok: true; fields: ProjectField[] } | { ok: false; error: string } {
  if (input === undefined) return { ok: true, fields: [] };
  if (!Array.isArray(input)) return { ok: false, error: 'fields 는 목록이어야 합니다.' };
  if (input.length > PROJECT_FIELDS_MAX) return { ok: false, error: `항목은 ${PROJECT_FIELDS_MAX}개까지입니다.` };
  const fields: ProjectField[] = [];
  for (const f of input) {
    const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
    const label = typeof o.label === 'string' ? o.label.trim().slice(0, 60) : '';
    const value = typeof o.value === 'string' ? o.value.trim().slice(0, 2000) : o.value === null || o.value === undefined ? '' : String(o.value).slice(0, 2000);
    if (!label) return { ok: false, error: '항목 이름(label)이 비었습니다.' };
    const evidence = typeof o.evidence === 'string' && o.evidence.trim() ? o.evidence.trim().slice(0, 500) : undefined;
    fields.push({ label, value, ...(evidence ? { evidence } : {}) });
  }
  return { ok: true, fields };
}
