/*
 * 구글 시트·문서·슬라이드 만들기(2026-11-29 학교 업무 흐름 ⑤⑥, 세 모델 합의 A·F).
 * 권한은 지금과 같은 drive.file 하나(이 앱이 만든 파일만). Google Cloud 에서 Sheets·Docs·Slides API 를 켜 두어야 한다(꺼져 있으면 켜는 법을 알려 준다).
 * 만든 파일은 비공개가 기본이다. '링크 있는 누구나'로 여는 것은 따로 부른다(shareAnyone) — 계획에 따로 보이고 승인한 것만.
 * fetch 는 바꿔 끼울 수 있게 받는다(시험·드라이브판).
 */
import { googleErrorMessage, type Fetch, type GoogleApiName } from './google-forms';

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DOCS = 'https://docs.googleapis.com/v1/documents';
const SLIDES = 'https://slides.googleapis.com/v1/presentations';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';

async function call<T>(f: Fetch, token: string, method: 'GET' | 'POST' | 'PUT', url: string, body: unknown, api: GoogleApiName): Promise<T> {
  const res = await f(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(googleErrorMessage(res.status, await res.json().catch(() => null), api));
  return (await res.json()) as T;
}

/** 수합 시트 — 탭 하나('수합')에 머리줄을 쓰고 첫 줄을 고정한다 */
export const SHEET_TAB = '수합';
export async function createSheet(token: string, title: string, headers: string[], f: Fetch = fetch): Promise<{ spreadsheet_id: string; url: string }> {
  const made = await call<{ spreadsheetId: string; spreadsheetUrl: string; sheets?: { properties?: { sheetId?: number } }[] }>(
    f,
    token,
    'POST',
    SHEETS,
    { properties: { title, locale: 'ko_KR', timeZone: 'Asia/Seoul' }, sheets: [{ properties: { title: SHEET_TAB, gridProperties: { frozenRowCount: 1 } } }] },
    'Google Sheets API',
  );
  await call(f, token, 'PUT', `${SHEETS}/${made.spreadsheetId}/values/${encodeURIComponent(`${SHEET_TAB}!A1`)}?valueInputOption=RAW`, { values: [headers] }, 'Google Sheets API');
  // 머리줄 굵게(실패해도 시트는 쓸 수 있다)
  const sheetId = made.sheets?.[0]?.properties?.sheetId ?? 0;
  await call(
    f,
    token,
    'POST',
    `${SHEETS}/${made.spreadsheetId}:batchUpdate`,
    { requests: [{ repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } }] },
    'Google Sheets API',
  ).catch(() => undefined);
  return { spreadsheet_id: made.spreadsheetId, url: made.spreadsheetUrl };
}

/** 문서 한 편: 제목 + 단락(소제목은 제목 2) */
export interface DocSection {
  heading?: string;
  text: string;
}
export async function createDoc(token: string, title: string, sections: DocSection[], f: Fetch = fetch): Promise<{ document_id: string; url: string }> {
  const made = await call<{ documentId: string }>(f, token, 'POST', DOCS, { title }, 'Google Docs API');
  // 글을 한 번에 넣고, 소제목 범위만 제목 2 로 바꾼다(문서 처음 위치는 1)
  let text = '';
  const headings: { start: number; end: number }[] = [];
  for (const s of sections) {
    if (s.heading) {
      const start = 1 + text.length;
      text += `${s.heading}\n`;
      headings.push({ start, end: 1 + text.length });
    }
    if (s.text) text += `${s.text}\n`;
  }
  if (text) {
    await call(
      f,
      token,
      'POST',
      `${DOCS}/${made.documentId}:batchUpdate`,
      {
        requests: [
          { insertText: { location: { index: 1 }, text } },
          ...headings.map((h) => ({ updateParagraphStyle: { range: { startIndex: h.start, endIndex: h.end }, paragraphStyle: { namedStyleType: 'HEADING_2' }, fields: 'namedStyleType' } })),
        ],
      },
      'Google Docs API',
    );
  }
  return { document_id: made.documentId, url: `https://docs.google.com/document/d/${made.documentId}/edit` };
}

/** 슬라이드: 첫 쪽은 표지(제목·부제), 나머지는 제목 + 글머리 */
export interface SlideSpec {
  title: string;
  bullets: string[];
}
export async function createSlides(token: string, title: string, subtitle: string, slides: SlideSpec[], f: Fetch = fetch): Promise<{ presentation_id: string; url: string }> {
  const made = await call<{ presentationId: string; slides?: { objectId: string }[] }>(f, token, 'POST', SLIDES, { title }, 'Google Slides API');
  const id = (n: string) => `ssb_${n}_${Math.random().toString(36).slice(2, 10)}`;
  const requests: unknown[] = [];
  // 새 발표 자료에 딸려 온 빈 쪽은 지우고 우리 틀로 다시 만든다
  for (const s of made.slides ?? []) requests.push({ deleteObject: { objectId: s.objectId } });
  const cover = { slide: id('cover'), title: id('t'), sub: id('s') };
  requests.push({
    createSlide: {
      objectId: cover.slide,
      slideLayoutReference: { predefinedLayout: 'TITLE' },
      placeholderIdMappings: [
        { layoutPlaceholder: { type: 'CENTERED_TITLE', index: 0 }, objectId: cover.title },
        { layoutPlaceholder: { type: 'SUBTITLE', index: 0 }, objectId: cover.sub },
      ],
    },
  });
  requests.push({ insertText: { objectId: cover.title, text: title } });
  if (subtitle) requests.push({ insertText: { objectId: cover.sub, text: subtitle } });
  for (const s of slides) {
    const ids = { slide: id('p'), title: id('t'), body: id('b') };
    requests.push({
      createSlide: {
        objectId: ids.slide,
        slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' },
        placeholderIdMappings: [
          { layoutPlaceholder: { type: 'TITLE', index: 0 }, objectId: ids.title },
          { layoutPlaceholder: { type: 'BODY', index: 0 }, objectId: ids.body },
        ],
      },
    });
    requests.push({ insertText: { objectId: ids.title, text: s.title } });
    if (s.bullets.length) requests.push({ insertText: { objectId: ids.body, text: s.bullets.join('\n') } });
  }
  await call(f, token, 'POST', `${SLIDES}/${made.presentationId}:batchUpdate`, { requests }, 'Google Slides API');
  return { presentation_id: made.presentationId, url: `https://docs.google.com/presentation/d/${made.presentationId}/edit` };
}

/** 링크가 있는 누구나(보기 reader / 편집 writer). 학교 계정 정책으로 막히면 false */
export async function shareAnyone(token: string, fileId: string, role: 'reader' | 'writer', f: Fetch = fetch): Promise<boolean> {
  try {
    await call(f, token, 'POST', `${DRIVE}/${fileId}/permissions`, { type: 'anyone', role }, 'Google Drive API');
    return true;
  } catch {
    return false;
  }
}
