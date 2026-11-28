import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkPage, pageChanged, pageParts, type BlockDto } from '@jarvis/shared';
import { buildShareView, renderSharePage } from '../src/shares/share-page';

const block = (config: Record<string, unknown>): BlockDto =>
  ({ id: 'b', type: 'page', title: '체험학습 안내', pinned: false, layout_lg: { x: 0, y: 0, w: 8, h: 9 }, config, source_table_id: null }) as unknown as BlockDto;

describe('안내 페이지', () => {
  it('https 링크만, 본문은 글자만', () => {
    assert.equal(checkPage({ body: '안내', links: [{ url: 'http://a.kr' }] }).ok, false);
    assert.equal(checkPage({ body: '안내', links: [{ url: 'javascript:alert(1)' }] }).ok, false);
    const ok = checkPage({ body: '안내', links: [{ title: '신청', url: 'https://forms.gle/abc' }] });
    assert.ok(ok.ok);
  });
  it('소제목·단락 나누기', () => {
    assert.deepEqual(pageParts('## 일정\n12월 3일\n\n준비물 없음'), [{ h: '일정' }, { p: '12월 3일' }, { p: '준비물 없음' }]);
  });
  it('공유 링크에는 게시본만 — 초안·HTML 은 그대로 나가지 않는다', async () => {
    const deps = {} as any;
    const draftOnly = await buildShareView(deps, 'u', 'Asia/Seoul', block({ page: { body: '비밀 초안', links: [], contact: '' } }), {});
    assert.equal(draftOnly.parts?.length, 0);
    const v = await buildShareView(
      deps,
      'u',
      'Asia/Seoul',
      block({ page: { body: '새 초안', links: [], contact: '' }, published: { body: '## 일정\n<script>x</script>', links: [], contact: '교무실', at: '2026-11-29T00:00:00Z' } }),
      {},
    );
    const html = renderSharePage(v, 'Asia/Seoul');
    assert.ok(!html.includes('새 초안'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('<h2>일정</h2>'));
    assert.ok(html.includes('noindex'));
  });
  it('초안이 게시본과 다르면 알린다', () => {
    const p = { body: 'a', links: [], contact: '' };
    assert.equal(pageChanged(p, undefined), true);
    assert.equal(pageChanged(p, { ...p, at: 'x' }), false);
    assert.equal(pageChanged({ ...p, body: 'b' }, { ...p, at: 'x' }), true);
  });
});
