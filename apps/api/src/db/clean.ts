/**
 * 글자 0(NUL)은 Postgres 가 받지 않는다 — 글(text)엔 바이트 오류, jsonb 엔 "unsupported Unicode escape sequence".
 * PDF 에서 뽑은 글·AI 가 PDF 를 읽고 옮긴 글에 섞여 와서 첨부·저장이 실패하던 것(2026-11-30 선생님 "PDF 첨부하면 자꾸 에러").
 * 모든 저장 길목(서버판 db.service·드라이브판 local/db)에서 지운다: 글자 0, JSON 문자열 안의 \u0000 표기(앞 역슬래시가 짝수일 때만 — 글자 그대로 쓴 "\\u0000"은 남김).
 */
const ESC = /(^|[^\\])((?:\\\\)*)\\u0000/g;
export function cleanParams(params: unknown[]): unknown[] {
  const fix = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (!v.includes('\u0000') && !v.includes('\\u0000')) return v;
      let out = v.replace(/\u0000/g, '');
      // 겹친 표기(\u0000\u0000)도 모두 — 바뀌지 않을 때까지
      for (let prev = ''; prev !== out; ) {
        prev = out;
        out = out.replace(ESC, '$1$2');
      }
      return out;
    }
    return Array.isArray(v) ? v.map(fix) : v;
  };
  return params.map(fix);
}
