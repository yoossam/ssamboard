/*
 * 학생 명단(2026-11-30 선생님 "학생 명단은 교사가 수업 보드에 미리 입력, 그 이름을 똑같이 입력해야 퀴즈에 들어옴, 결과는 DB 에 — 나중에 평가까지").
 * 11-28 에는 명단을 이 기기에만 두었지만(roster.ts), 평가로 이어 가려고 서버 DB(students)에 둔다.
 * AI 는 설정 → AI 기능의 '학생 명단'을 켠 때만 이름을 읽고 바꾼다(교사의 AI 열쇠로 — 끄면 이름이 AI 로 가지 않는다).
 */

export interface StudentDto {
  id: string;
  name: string;
  number: number | null;
  /** 이 학생이 낸 퀴즈 수·평균(맞힌 비율 %) — 평가로 이어 갈 바탕 */
  quizzes: number;
  avg_percent: number | null;
  last_at: string | null;
}

export const STUDENT_MAX = 60;
export const STUDENT_NAME_MAX = 20;

/** 이름 맞추기 열쇠: 띄어쓰기만 뗀다(“똑같이 입력” — 글자는 같아야 한다, 띄어쓰기 실수만 봐줌) */
export const studentKey = (s: string): string => s.replace(/\s+/g, '').normalize('NFC');

/** 명단 글 → [{번호, 이름}]. 한 줄에 한 명: "김민수", "3 김민수", "3번 김민수", "3. 김민수", "김민수, 이서연"(쉼표도) */
export function parseStudents(text: string): { number: number | null; name: string }[] {
  const out: { number: number | null; name: string }[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\n,\t;]+/)) {
    const m = raw.trim().match(/^(\d{1,3})\s*(?:번|\.|\))?\s*(.+)$/);
    const name = (m ? m[2] : raw)
      .replace(/[\u0000-\u001f<>]/g, '')
      .trim()
      .slice(0, STUDENT_NAME_MAX);
    const key = studentKey(name);
    // 같은 이름도 번호가 다르면 다른 학생(동명이인 — 코덱스 검토). 번호까지 같으면 한 번만
    const id = `${key}#${m ? Number(m[1]) : ''}`;
    if (!key || seen.has(id) || (!m && out.some((o) => studentKey(o.name) === key))) continue;
    seen.add(id);
    out.push({ number: m ? Number(m[1]) : null, name });
  }
  return out.slice(0, STUDENT_MAX);
}

/** 저장 열쇠: 이름(띄어쓰기 뗌), 명단에 같은 이름이 둘 이상이면 '이름#번호' */
export function studentKeys(list: { number: number | null; name: string }[]): string[] {
  const count = new Map<string, number>();
  for (const s of list) count.set(studentKey(s.name), (count.get(studentKey(s.name)) ?? 0) + 1);
  return list.map((s) => ((count.get(studentKey(s.name)) ?? 0) > 1 ? `${studentKey(s.name)}#${s.number ?? ''}` : studentKey(s.name)));
}

/** 학생이 적은 입장 이름 → {번호, 이름}("3 김민수"·"3번 김민수"·"김민수") */
export function parseJoinName(text: string): { number: number | null; key: string } {
  const m = text.trim().match(/^(\d{1,3})\s*(?:번|\.|\))?\s*(.+)$/);
  return { number: m ? Number(m[1]) : null, key: studentKey(m ? m[2] : text) };
}

/** 두 글자 성(남궁·선우·제갈·황보 등) */
const DOUBLE_SURNAMES = ['남궁', '선우', '제갈', '황보', '독고', '사공', '서문', '동방', '어금', '망절'];
/** 이름만(성을 뗀 것) — 명단은 '성+이름'이 기본(2026-11-30 선생님 "이름만 같아도 같은 학생") */
export function givenNames(key: string): string[] {
  const out: string[] = [];
  if (key.length >= 2) out.push(key.slice(1));
  if (key.length >= 3 && DOUBLE_SURNAMES.some((d) => key.startsWith(d))) out.push(key.slice(2));
  return out;
}

/**
 * 학생이 적은 이름으로 명단에서 찾기. 성+이름이 같으면 그 학생, 없으면 이름만 같은 학생.
 * 둘 이상이면(동명이인·이름만 같은 친구) 번호로 가르고, 번호가 없으면 ambiguous.
 */
export function matchStudent<T extends { name_key: string; number: number | null }>(students: T[], input: string): { kind: 'ok'; student: T } | { kind: 'none' } | { kind: 'ambiguous' } {
  const want = parseJoinName(input);
  if (!want.key) return { kind: 'none' };
  const base = (k: string) => k.split('#')[0];
  const full = students.filter((s) => base(s.name_key) === want.key);
  const pool = full.length > 0 ? full : students.filter((s) => givenNames(base(s.name_key)).includes(want.key));
  if (pool.length === 1) return { kind: 'ok', student: pool[0] };
  if (pool.length === 0) return { kind: 'none' };
  const byNo = want.number === null ? [] : pool.filter((s) => s.number === want.number);
  return byNo.length === 1 ? { kind: 'ok', student: byNo[0] } : { kind: 'ambiguous' };
}
