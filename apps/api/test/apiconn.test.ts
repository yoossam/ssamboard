import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { apiPathAllowed, checkApiQuery, checkApiSpec } from '@jarvis/shared';
import { blockedIp, safeGet } from '../src/connectors/http-api';

describe('바깥 API 연결', () => {
  it('주소는 https 도메인만, 경로는 허용 앞부분만', () => {
    assert.equal(checkApiSpec({ base_url: 'http://a.kr', paths: ['/x'] }).ok, false);
    assert.equal(checkApiSpec({ base_url: 'https://127.0.0.1', paths: ['/x'] }).ok, false);
    assert.equal(checkApiSpec({ base_url: 'https://api.example.com/v1', paths: ['/x'] }).ok, false);
    const c = checkApiSpec({ base_url: 'https://open.neis.go.kr', paths: ['/hub/mealServiceDietInfo'], auth: { kind: 'query', name: 'KEY' } });
    assert.ok(c.ok);
    if (!c.ok) return;
    assert.equal(apiPathAllowed(c.spec, '/hub/mealServiceDietInfo'), true);
    assert.equal(apiPathAllowed(c.spec, '/hub/mealServiceDietInfoX'), false);
    assert.equal(apiPathAllowed(c.spec, '/hub/mealServiceDietInfo/../../admin'), false);
    assert.equal(apiPathAllowed(c.spec, '/other'), false);
  });
  it('조회 값은 글자만 20개까지', () => {
    assert.equal(checkApiQuery({ a: { b: 1 } }).ok, false);
    assert.deepEqual(checkApiQuery({ ATPT: 'Q10', n: 3 }), { ok: true, query: { ATPT: 'Q10', n: '3' } });
  });
  it('내부망 주소를 막는다', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.5', '169.254.169.254', '100.64.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])
      assert.equal(blockedIp(ip), true, ip);
    for (const ip of ['8.8.8.8', '211.43.1.2', '2606:4700::1111']) assert.equal(blockedIp(ip), false, ip);
  });
  it('localhost·IP 주소로는 부르지 않는다', async () => {
    await assert.rejects(safeGet('https://127.0.0.1/x', {}), /IP 주소/);
    await assert.rejects(safeGet('https://localhost/x', {}), /내부망/);
  });
});

describe('열쇠 가리기', () => {
  it('응답이 열쇠를 되돌려 보내도 가린다(원문·주소 인코딩·base64)', async () => {
    const { scrubSecret } = await import('../src/connectors/connectors.service');
    const key = 'abc+/=KEY123';
    const echoed = `url=https://x/y?KEY=${encodeURIComponent(key)} raw=${key} b64=${Buffer.from(key).toString('base64')}`;
    const out = scrubSecret(echoed, key);
    assert.ok(!out.includes(key) && !out.includes(encodeURIComponent(key)) && !out.includes(Buffer.from(key).toString('base64')));
    assert.match(out, /열쇠 가림/);
  });
});
