import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoGroupOf, readAutoPrefs } from '@jarvis/shared';
import { recurringKey } from '../src/auto/suggestions.service';

describe('AI 바로 처리 갈래', () => {
  it('말로 시킨 작은 일은 갈래가 있고, 지우기·바깥·큰 변경은 승인', () => {
    assert.equal(autoGroupOf('add_task', {}), 'tasks');
    assert.equal(autoGroupOf('update_block', { title: 'x' }), 'notes');
    assert.equal(autoGroupOf('update_block', { code: 'x' }), null);
    assert.equal(autoGroupOf('update_menu', { pinned: true }), 'notes');
    assert.equal(autoGroupOf('update_menu', { label: '새 이름' }), null);
    assert.equal(autoGroupOf('update_doc', { id: 'x', summary: '요약' }), 'records');
    assert.equal(autoGroupOf('update_doc', { id: 'x', status: 'read' }), null, '상태는 승인');
    assert.equal(autoGroupOf('update_task', { id: 'x', status: 'done' }), null, '완료는 승인');
    assert.equal(autoGroupOf('update_event', { id: 'x', start_at: 'y' }), null, '일정 옮기기는 승인');
    assert.equal(autoGroupOf('update_block', { id: 'x', position: 'top-left' }), null, '자리 옮기기는 승인');
    assert.equal(autoGroupOf('remember', { text: 'x' }), null, '기억은 승인');
    assert.equal(autoGroupOf('update_doc', { status: 'done' }), null);
    for (const t of ['delete_block', 'create_form', 'create_sheet', 'publish_page', 'create_share', 'edit_file', 'add_rows', 'create_table', 'create_api_connection'])
      assert.equal(autoGroupOf(t, {}), null, t);
  });
  it('설정 읽기: 기본값·모르는 칸 무시·공문 요약은 기본 끔', () => {
    const p = readAutoPrefs({ apply: { tasks: false, evil: true }, doc_summary: 'yes' });
    assert.equal(p.apply.tasks, false);
    assert.equal(p.apply.notes, true);
    assert.equal(p.doc_summary, false);
    assert.equal((p.apply as any).evil, undefined);
  });
  it('되풀이 열쇠는 숫자·차수를 뗀다', () => {
    assert.equal(recurringKey('자전거 수업 (3,4교시)'), recurringKey('자전거 수업 (5,6교시)'));
    assert.equal(recurringKey('해커톤 연수 2차'), recurringKey('해커톤 연수 3차'));
  });
});

describe('바로 처리 판단(AiService.autoEligible)', () => {
  it('바깥 글을 읽었거나·단계가 많거나·갈래를 껐으면 승인', async () => {
    const { AiService } = await import('../src/ai/ai.service');
    const svc = Object.create(AiService.prototype) as any;
    const user = { auto_prefs: {} } as any;
    const step = (tool: string, input: Record<string, unknown> = {}) => ({ tool, input, title: '', detail: '' });
    assert.equal(svc.autoEligible(user, [step('add_task')], false), true);
    assert.equal(svc.autoEligible(user, [step('add_task')], true), false, '첨부·공문을 읽은 차례');
    assert.equal(svc.autoEligible(user, [step('add_task'), step('delete_block')], false), false, '하나라도 승인 단계');
    assert.equal(
      svc.autoEligible(
        user,
        Array.from({ length: 6 }, () => step('add_task')),
        false,
      ),
      false,
      '단계가 많음',
    );
    assert.equal(svc.autoEligible({ auto_prefs: { apply: { tasks: false } } }, [step('add_task')], false), false, '갈래를 끔');
    assert.equal(svc.autoEligible(user, [], false), false);
  });
});
