import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { hwpText } from '../src/files/hwp';

const fixture = new Uint8Array(readFileSync(new URL('./fixtures/work_report.hwp', import.meta.url)));

describe('옛 한글(.hwp) 글자 뽑기', () => {
  it('본문과 표 안 글을 읽는다', async () => {
    const text = await hwpText(fixture);
    assert.match(text, /^주간업무보고서/);
    assert.match(text, /금주 진행업무\n업무내용\n완결여부/);
    assert.doesNotMatch(text, /[\u0000-\u0008�]/);
  });
  it('한글 파일이 아니면 분명히 거절', async () => {
    await assert.rejects(hwpText(new TextEncoder().encode('hello'.repeat(200))), /HWP 5.0/);
  });
  it('잘린 파일은 손상으로 거절(멈추지 않음)', async () => {
    await assert.rejects(hwpText(fixture.subarray(0, 4096)), /손상|잘렸|아닙니다/);
  });
  it('배포용 표시가 켜진 파일은 거절', async () => {
    // FileHeader 의 속성 칸(36번째 바이트)에서 배포용 비트를 켠 사본
    const copy = new Uint8Array(fixture);
    const sig = new TextEncoder().encode('HWP Document File');
    let at = -1;
    for (let i = 0; i < copy.length - sig.length && at < 0; i++) if (sig.every((b, k) => copy[i + k] === b)) at = i;
    assert.ok(at > 0);
    copy[at + 36] |= 0x4;
    await assert.rejects(hwpText(copy), /배포용/);
  });
});
