import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseJoinName, parseStudents, studentKey, studentKeys } from '@jarvis/shared';

describe('학생 명단', () => {
  it('한 줄에 한 명, 번호는 앞에(3 / 3번 / 3.), 쉼표·탭도, 같은 이름은 한 번', () => {
    assert.deepEqual(parseStudents('1 김민수\n2번 이서연\n3. 박지후\n최 하윤, 김민수\n\n'), [
      { number: 1, name: '김민수' },
      { number: 2, name: '이서연' },
      { number: 3, name: '박지후' },
      { number: null, name: '최 하윤' },
    ]);
  });
  it('동명이인은 번호로 가른다 — 저장 열쇠 이름#번호, 입장은 "3 김민수"', () => {
    const list = parseStudents('3 김민수\n7 김민수\n8 이서연');
    assert.equal(list.length, 3);
    assert.deepEqual(studentKeys(list), ['김민수#3', '김민수#7', '이서연']);
    assert.deepEqual(parseJoinName('7번 김민수'), { number: 7, key: '김민수' });
    assert.deepEqual(parseJoinName('김 민수'), { number: null, key: '김민수' });
  });
  it('이름 맞추기는 띄어쓰기만 봐준다(글자는 같아야)', () => {
    assert.equal(studentKey('최 하윤'), studentKey('최하윤'));
    assert.notEqual(studentKey('최하윤'), studentKey('최하연'));
    assert.notEqual(studentKey('김민수'), studentKey('김민수1'));
  });
});
