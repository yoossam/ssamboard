import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanParams } from '../src/db/clean';

describe('저장 전 글자 0(NUL) 지우기', () => {
  it('글자 0·JSON 안의 \\u0000 표기를 지우고, 글자 그대로 쓴 \\\\u0000 과 나머지는 그대로', () => {
    const json = JSON.stringify({ t: 'a\u0000b', keep: 'c\\u0000d' });
    const [a, b, c, d] = cleanParams(['x\u0000y', json, ['p\u0000', 'q'], 42]) as any[];
    assert.equal(a, 'xy');
    assert.deepEqual(JSON.parse(b), { t: 'ab', keep: 'c\\u0000d' });
    assert.deepEqual(c, ['p', 'q']);
    assert.equal(d, 42);
    assert.equal(JSON.parse(cleanParams([JSON.stringify('\u0000\u0000z')])[0] as string), 'z');
  });
});
