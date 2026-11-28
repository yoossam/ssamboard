#!/usr/bin/env node
/*
 * 공문 보내기(2026-11-29 학교 업무 흐름 ①) — 에이전트 브라우저·자동화가 업무포털에서 내려받은 공문을 쌤보드 공문함에 넣는다.
 * 쌤보드 설정 → 연결 → [웹훅 추가]로 받은 주소와 서명 키를 쓴다(주소 끝에 /docs 를 붙여 보낸다).
 *
 *   SSAM_HOOK_URL=https://내-쌤보드/api/webhooks/<id>/<비밀> SSAM_HOOK_KEY=<서명 키> \
 *     node scripts/send-doc.mjs --title "2026 정보교육 운영 계획 제출" --sender "○○교육지원청" --doc-no "정보-1234" --deadline 2026-12-10 공문.hwp 붙임1.hwpx
 *
 * 같은 공문을 두 번 보내도 한 번만 들어간다(--request-id 를 주지 않으면 제목·문서번호·파일 내용으로 만든다).
 * 주소·키는 명령 줄이 아니라 환경 변수로 준다(기록에 남지 않게). 파일 5개·하나 5MB·합 15MB.
 */
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const title = opt('title');
const sender = opt('sender');
const docNo = opt('doc-no');
const deadline = opt('deadline');
const receivedOn = opt('received-on');
const body = opt('body');
let requestId = opt('request-id');
const url = process.env.SSAM_HOOK_URL;
const key = process.env.SSAM_HOOK_KEY;
if (!url || !key || !title) {
  console.error('쓰는 법: SSAM_HOOK_URL=... SSAM_HOOK_KEY=... node scripts/send-doc.mjs --title "제목" [--sender ..] [--doc-no ..] [--deadline YYYY-MM-DD] 파일...');
  process.exit(2);
}
const files = args.map((p) => ({ name: basename(p), data: readFileSync(p).toString('base64') }));
if (!requestId) {
  const h = createHash('sha256').update(`${title}|${docNo ?? ''}`);
  for (const f of files) h.update(f.data);
  requestId = `doc-${h.digest('hex').slice(0, 40)}`;
}
const raw = JSON.stringify({ request_id: requestId, title, sender, doc_no: docNo, deadline, received_on: receivedOn, body, files });
const ts = Math.floor(Date.now() / 1000);
const signature = createHmac('sha256', key).update(`${ts}.${raw}`).digest('hex');
const res = await fetch(`${url.replace(/\/$/, '')}/docs`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Jarvis-Timestamp': String(ts), 'X-Jarvis-Signature': `sha256=${signature}` },
  body: raw,
});
const text = await res.text();
if (!res.ok) {
  console.error(`실패(${res.status}): ${text}`);
  process.exit(1);
}
const r = JSON.parse(text);
console.log(r.duplicate ? `이미 받은 공문입니다(${r.id}).` : `공문함에 넣었습니다(${r.id}).`);
