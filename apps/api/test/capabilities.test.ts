import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allowedTools, CAPABILITIES } from '@jarvis/shared';
import { ALL_TOOLS } from '../src/ai/tools';

/**
 * 대원칙(2026-11-29 선생님): 앱 기능은 AI 기능으로 따로 등록하고 설정에서 켜고 끈다.
 * 새 AI 도구를 만들고 packages/shared/src/capabilities.ts 에 등록하지 않으면 여기서 실패한다.
 */
describe('AI 기능 목록(대원칙)', () => {
  it('모든 AI 도구가 정확히 한 기능에 등록돼 있다', () => {
    const where = new Map<string, string[]>();
    for (const c of CAPABILITIES) for (const t of c.tools) where.set(t, [...(where.get(t) ?? []), c.id]);
    const missing = ALL_TOOLS.map((t) => t.name).filter((n) => !where.has(n));
    assert.deepEqual(missing, [], `capabilities.ts 에 등록하지 않은 AI 도구: ${missing.join(', ')}`);
    const twice = [...where].filter(([, ids]) => ids.length > 1).map(([t]) => t);
    assert.deepEqual(twice, [], `두 기능에 겹친 도구: ${twice.join(', ')}`);
    const ghost = [...where.keys()].filter((t) => !ALL_TOOLS.some((x) => x.name === t));
    assert.deepEqual(ghost, [], `없는 도구를 가리킴: ${ghost.join(', ')}`);
  });
  it('끈 기능의 도구는 빠지고, 기본(core)은 끌 수 없다', () => {
    const t = allowedTools(['google', 'board']);
    assert.equal(t.has('create_sheet'), false);
    assert.equal(t.has('get_board'), true);
    assert.equal(t.has('add_task'), true);
  });
});
