import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { freeWrapperHtml, checkFreeHtml, checkLessonSpec, classifyByName, pageScore, renderLessonHtml, searchTerms, splitParts, wrapFreeHtml } from '@jarvis/shared';
import { parsePages } from '../src/refs/refs.service';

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
  it('왼쪽 수업 과정 메뉴 + 오른쪽 내용 — 단계마다 메뉴 하나·내용 칸 하나, 스크립트 없이 #표시로 고른다(2026-11-30)', () => {
    const c = checkLessonSpec(spec);
    assert.ok(c.ok);
    if (!c.ok) return;
    const t = renderLessonHtml(c.spec, 'teacher');
    const n = c.spec.sections.length + 1; // 시작(목표) + 단계들
    assert.equal((t.match(/<nav aria-label="수업 과정">/g) ?? []).length, 1);
    assert.equal((t.match(/class="pane" id="s\d+"/g) ?? []).length, n);
    for (let k = 0; k < n; k++) assert.ok(t.includes(`href="#s${k}"`) && t.includes(`id="s${k}"`), `s${k}`);
    assert.ok(!/<script/i.test(t));
    assert.ok(t.includes('.pane:target{display:block}'));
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
    // 학생용은 퀴즈를 페이지 안에서 바로 풀고(쌤보드 퀴즈 틀), 교사용(교실 TV)은 QR(2026-11-30)
    assert.ok(st.includes('class="quizframe"') && st.includes('src="https://example.com/q/AbCdEfGh12345"') && !st.includes('class="qz"'));
    // 교사용 퀴즈 QR 은 누르면 화면 가득(스크립트 없이 details — 2026-11-30)
    assert.ok(t.includes('<details class="qz">') && t.includes('class="big"') && !t.includes('class="quizframe"'));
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
  it('쌤보드 글꼴을 넣는다 — 틀 방식은 문서 안 @font-face·말차 색, 자유 HTML 은 약한 기본 글꼴(AI 글꼴이 이김)', () => {
    const c = checkLessonSpec(spec);
    assert.ok(c.ok);
    if (!c.ok) return;
    const face = "@font-face{font-family:'A2Z';src:url(data:font/woff2;base64,AAAA)}";
    const t = renderLessonHtml(c.spec, 'student', '', face);
    assert.ok(t.includes(face) && t.includes("font-family:'A2Z'") && t.includes('#f0f0e0'));
    const w = wrapFreeHtml('<html><head></head><body>x</body></html>', face);
    assert.ok(w.includes(face) && w.includes(':where(html){font-family:'));
    assert.ok(w.indexOf('Content-Security-Policy') < w.indexOf(face));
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

describe('수업 자료실 이름 분류', () => {
  it('과목·학년·단원·종류를 파일 이름에서', () => {
    assert.deepEqual(classifyByName('3학년 과학 2단원 자석의 성질 지도서.pdf'), { kind: 'textbook', subject: '과학', grade: '3학년', unit: '2단원' });
    assert.equal(classifyByName('분수 활동지.hwp').kind, 'worksheet');
    assert.equal(classifyByName('IMG_0001.JPG', 'image/jpeg').kind, 'photo');
    assert.equal(classifyByName('수학 5-1 발표.pptx').grade, '5학년');
    assert.equal(classifyByName('메모.txt').kind, 'other');
    assert.equal(classifyByName('2026 정보교육 운영계획.hwp').kind, 'plan');
    assert.equal(classifyByName('체험학습 신청서 양식.hwpx').kind, 'form');
  });
});

describe('자료 글 검색', () => {
  it('긴 글을 문단 끝에서 나누고, 낱말·점수·쪽 범위', () => {
    const parts = splitParts('가'.repeat(1000) + '\n' + '나'.repeat(1000));
    assert.equal(parts.length, 2);
    assert.ok(parts[0].endsWith('가') && parts[1].startsWith('나'));
    assert.deepEqual(searchTerms('자석  N극, 자석 나'), ['자석', 'N극']);
    assert.ok(pageScore('자석 자석 N극', ['자석', 'N극']) > pageScore('자석', ['자석', 'N극']));
    assert.deepEqual(parsePages('3-5,8,99', 10), [3, 4, 5, 8]);
    assert.deepEqual(parsePages('', 3), [1, 2, 3]);
  });
});

describe('쪽 범위 막기', () => {
  it('아주 큰 수·많은 조각도 바로 끝난다', () => {
    assert.deepEqual(parsePages('9'.repeat(309), 10), []);
    assert.deepEqual(parsePages('1-99999', 3), [1, 2, 3]);
    assert.equal(parsePages(Array(1000).fill('1').join(','), 5).length, 1);
  });
});

describe('수업자료 링크·QR(2026-11-30)', () => {
  it("quiz_url 'auto' 를 받고, 페이지 QR 은 왼쪽 메뉴 아래 카드에(누르면 크게, 인쇄 때 숨김)", () => {
    const c = checkLessonSpec({ title: 't', goals: [], sections: [{ kind: 'quiz', title: 'q', quiz_url: 'auto' }] });
    assert.ok(c.ok);
    if (!c.ok) return;
    const t = renderLessonHtml(c.spec, 'teacher', '', '', 'https://example.com/l/abcdefghijklmnop');
    assert.ok(t.includes('class="qrbox"') && t.includes('example.com/l/abcdefghijklmnop') && /@media print\{[^@]*\.side \.qrbox[^}]*display:none/.test(t));
    assert.ok(!renderLessonHtml(c.spec, 'teacher').includes('class="qrbox"'));
    const w = freeWrapperHtml('t', '/l/x/raw', 'https://example.com/l/x');
    assert.ok(w.includes('class="qrc"') && !/<script/i.test(w));
  });
});

describe('수업자료 영상(2026-11-30)', () => {
  it('유튜브 주소·구간을 알아보고 개인정보 보호 주소로 원하는 구간만', () => {
    const c = checkLessonSpec({ title: 't', goals: [], sections: [{ kind: 'video', title: '자석 실험', youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', start: '2:10', end: '4:30' }] });
    assert.ok(c.ok);
    if (!c.ok) return;
    assert.deepEqual(c.spec.sections[0].video, { id: 'dQw4w9WgXcQ', start: 130, end: 270 });
    const h = renderLessonHtml(c.spec, 'student');
    assert.ok(h.includes('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=130&amp;end=270&amp;rel=0') || h.includes('embed/dQw4w9WgXcQ?start=130&end=270&rel=0'));
    assert.ok(h.includes('2:10~4:30'));
    assert.equal(checkLessonSpec({ title: 't', goals: [], sections: [{ kind: 'video', title: 'x', youtube: 'https://evil.example/watch?v=dQw4w9WgXcQ' }] }).ok, false);
    assert.equal(checkLessonSpec({ title: 't', goals: [], sections: [{ kind: 'video', title: 'x', youtube: 'dQw4w9WgXcQ', start: '3:00', end: '1:00' }] }).ok, false);
  });
  it('시각 읽기: 초·m:ss·h:mm:ss·한글', async () => {
    const { toSeconds, youtubeId } = await import('@jarvis/shared');
    assert.deepEqual(['83', '1:23', '01:02:03', '1분 23초', '2분'].map(toSeconds), [83, 83, 3723, 83, 120]);
    assert.deepEqual(['https://youtu.be/dQw4w9WgXcQ?t=5', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'nope'].map(youtubeId), ['dQw4w9WgXcQ', 'dQw4w9WgXcQ', null]);
  });
});

describe('영상 자리(2026-11-30)', () => {
  it('교사용엔 [영상 넣기] 안내, 학생용엔 빠짐', () => {
    const c = checkLessonSpec({
      title: 't',
      goals: [],
      sections: [
        { kind: 'intro', title: '열기' },
        { kind: 'video', title: '영상 보기', links: [{ title: '유튜브에서 찾기', url: 'https://www.youtube.com/results?search_query=x' }] },
      ],
    });
    assert.ok(c.ok);
    if (!c.ok) return;
    const t = renderLessonHtml(c.spec, 'teacher');
    const st = renderLessonHtml(c.spec, 'student');
    assert.ok(t.includes('영상 자리예요') && t.includes('영상 보기'));
    assert.ok(!st.includes('영상 보기') && !st.includes('youtube.com/results'));
  });
});
