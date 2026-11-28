import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDoc, createSheet, createSlides, shareAnyone } from '../src/connectors/google-docs';

/** 부른 주소·본문을 모으는 가짜 Google */
function fake(answers: Record<string, unknown>) {
  const calls: { url: string; method: string; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const key = Object.keys(answers).find((k) => url.includes(k));
    const body = key ? answers[key] : {};
    if (body === 403) return new Response(JSON.stringify({ error: { message: 'Google Sheets API has not been used' } }), { status: 403 });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { f, calls };
}

describe('구글 시트·문서·슬라이드 만들기', () => {
  it('시트: 만들고 머리줄을 쓴다', async () => {
    const { f, calls } = fake({
      'spreadsheets/S1': {},
      spreadsheets: { spreadsheetId: 'S1', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/S1/edit', sheets: [{ properties: { sheetId: 7 } }] },
    });
    const r = await createSheet('t', '동의서', ['이름', '제출'], f);
    assert.equal(r.spreadsheet_id, 'S1');
    assert.equal(calls[0].body.sheets[0].properties.title, '수합');
    assert.equal(calls[1].method, 'PUT');
    assert.deepEqual(calls[1].body.values, [['이름', '제출']]);
  });
  it('API 가 꺼져 있으면 켜는 법을 말한다', async () => {
    const { f } = fake({ spreadsheets: 403 });
    await assert.rejects(createSheet('t', 'x', ['a'], f), /Google Sheets API.*켜야/);
  });
  it('문서: 소제목 범위만 제목 2', async () => {
    const { f, calls } = fake({ documents: { documentId: 'D1' } });
    const r = await createDoc('t', '안내', [{ heading: '일정', text: '12월 3일' }, { text: '끝' }], f);
    assert.match(r.url, /D1/);
    const reqs = calls[1].body.requests;
    assert.equal(reqs[0].insertText.text, '일정\n12월 3일\n끝\n');
    assert.deepEqual(reqs[1].updateParagraphStyle.range, { startIndex: 1, endIndex: 4 });
  });
  it('슬라이드: 빈 쪽 지우고 표지 + 쪽', async () => {
    const { f, calls } = fake({ presentations: { presentationId: 'P1', slides: [{ objectId: 'blank' }] } });
    await createSlides('t', '연수', '11월', [{ title: '목표', bullets: ['하나', '둘'] }], f);
    const reqs = calls[1].body.requests;
    assert.deepEqual(reqs[0], { deleteObject: { objectId: 'blank' } });
    assert.equal(reqs.filter((r: any) => r.createSlide).length, 2);
    assert.ok(reqs.some((r: any) => r.insertText?.text === '하나\n둘'));
  });
  it('공유가 막히면 false', async () => {
    const f = (async () => new Response('{}', { status: 403 })) as typeof fetch;
    assert.equal(await shareAnyone('t', 'S1', 'writer', f), false);
  });
});
