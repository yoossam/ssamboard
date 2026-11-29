import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkFreeHtml, checkLessonSpec, renderLessonHtml, wrapFreeHtml } from '@jarvis/shared';

const spec = {
  title: '자석의 성질 <script>',
  goals: ['자석의 두 극을 안다'],
  sections: [
    { kind: 'intro', title: '자석 놀이', minutes: 5, body: '- 냉장고 자석\n- 클립' },
    { kind: 'practice', title: '문제', questions: [{ q: 'N극과 S극은?', a: '서로 끌어당긴다' }], teacher_note: '실험 키트 확인' },
    { kind: 'quiz', title: '퀴즈', quiz_url: '/q/AbCdEfGh12345' },
  ],
};

describe('수업자료 틀 방식', () => {
  it('검사: https 링크만, 구성이 있어야', () => {
    assert.equal(checkLessonSpec({ title: 'x', goals: [], sections: [] }).ok, false);
    assert.equal(checkLessonSpec({ title: 'x', goals: [], sections: [{ kind: 'material', title: 'a', links: [{ url: 'javascript:alert(1)' }] }] }).ok, false);
  });
  it('글자는 escape, 학생용은 정답·교사 메모를 뺀다, 퀴즈는 QR', () => {
    const c = checkLessonSpec(spec);
    assert.ok(c.ok);
    if (!c.ok) return;
    const t = renderLessonHtml(c.spec, 'teacher', 'https://example.com');
    const st = renderLessonHtml(c.spec, 'student', 'https://example.com');
    assert.ok(!t.includes('<script>') && t.includes('&lt;script&gt;'));
    assert.ok(t.includes('서로 끌어당긴다') && t.includes('실험 키트'));
    assert.ok(!st.includes('서로 끌어당긴다') && !st.includes('실험 키트'));
    assert.ok(st.includes('<svg class="qr"') && st.includes('https://example.com/q/AbCdEfGh12345'));
    assert.ok(!/<script/i.test(st));
  });
});

describe('수업자료 자유 HTML', () => {
  it('바깥 주소·네트워크·이동·form·iframe·저장소·eval 은 거절', () => {
    for (const bad of [
      '<img src="https://evil.example/x.png">',
      '<script>fetch("/api")</script>',
      '<script>location.href="x"</script>',
      '<form action="x"></form>',
      '<iframe></iframe>',
      '<script>localStorage.x=1</script>',
      '<script>eval("1")</script>',
      '<meta http-equiv="refresh" content="0;url=x">',
      '<input type=password id=p>',
    ])
      assert.equal(checkFreeHtml(bad).ok, false, bad);
  });
  it('안에서만 도는 활동은 통과하고, 보안 정책 meta 를 맨 앞에 붙인다', () => {
    const html =
      '<!doctype html><html><head><title>t</title></head><body><svg xmlns="http://www.w3.org/2000/svg"></svg><div id="a" draggable="true">N</div><script>document.getElementById("a").addEventListener("dragstart",()=>{})</script></body></html>';
    assert.ok(checkFreeHtml(html).ok);
    const w = wrapFreeHtml(html);
    assert.ok(w.indexOf('Content-Security-Policy') < w.indexOf('<title>'));
    assert.match(w, /connect-src 'none'/);
  });
});

describe('자유 HTML 겉 문서', () => {
  it('겉 문서는 스크립트가 없고 안쪽만 sandbox, 겉 정책은 frame-src self(바깥 이동 막기)·WebRTC 막기', async () => {
    const { freeWrapperHtml, FREE_WRAPPER_CSP, LESSON_FREE_CSP } = await import('@jarvis/shared');
    const w = freeWrapperHtml('끌어서 <b>', '/l/abc/raw');
    assert.ok(!/<script/i.test(w) && w.includes('sandbox="allow-scripts"') && w.includes('&lt;b&gt;'));
    assert.match(FREE_WRAPPER_CSP, /frame-src 'self'/);
    assert.match(LESSON_FREE_CSP, /webrtc 'block'/);
  });
});
