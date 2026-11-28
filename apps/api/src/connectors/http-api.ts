/*
 * 바깥 API 안전하게 읽기(2026-11-29 학교 업무 흐름 ⑥, 세 모델 합의 G) — 서버판만.
 * 내부망 찌르기(SSRF)를 막는다: https 만, 이름을 푼 '그 주소'로 바로 잇되(연결할 때 검사 — DNS 리바인딩 방지) 사설·루프백·링크로컬·CGNAT·메타데이터·멀티캐스트 주소는 거절,
 * 리다이렉트는 따라가지 않고, 10초·1MB 상한, GET 만. 열쇠는 머리글이나 조회 값으로만 붙이고 오류·결과에 되돌려 보내지 않는다.
 * node:https·node:dns 는 이름을 조립해 읽는다 — 브라우저 판(드라이브) 묶음에 들어가지 않게.
 */
/** 4 = IPv4, 6 = IPv6, 0 = 아님(node:net 없이 — 드라이브판 묶음에도 들어가므로) */
function isIP(s: string): 0 | 4 | 6 {
  if (/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s)) return 4;
  if (/^[0-9a-f:.]+$/i.test(s) && s.includes(':')) return 6;
  return 0;
}

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;

/** 막을 주소인가(IPv4·IPv6) */
export function blockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // 링크로컬·클라우드 메타데이터
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // 멀티캐스트·예약
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1') return true;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return blockedIp(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s) || s.startsWith('64:ff9b:') || s.startsWith('2001:db8');
  }
  return true;
}

export interface SafeGetResult {
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
}

/** 안전한 GET. url 은 이미 허용 경로 검사를 마친 것이어야 한다. */
export async function safeGet(url: string, headers: Record<string, string>): Promise<SafeGetResult> {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('https 주소만 부를 수 있습니다.');
  if (isIP(u.hostname.replace(/^\[|\]$/g, ''))) throw new Error('IP 주소로는 부를 수 없습니다(도메인만).');
  const httpsName = 'node:' + 'https';
  const dnsName = 'node:' + 'dns';
  const https = (await import(httpsName)) as typeof import('node:https');
  const dns = (await import(dnsName)) as typeof import('node:dns');
  // 연결할 때 이름을 풀고 그 주소를 검사한다 — 검사한 주소로만 잇는다(리바인딩으로 바꿔치기 못 함)
  const lookup = (hostname: string, options: any, cb: (err: Error | null, address?: any, family?: number) => void) => {
    dns.lookup(hostname, { all: true }, (err, addrs) => {
      if (err) return cb(err);
      const list = (addrs ?? []) as { address: string; family: number }[];
      const bad = list.find((a) => blockedIp(a.address));
      if (bad || list.length === 0) return cb(new Error('내부망 주소로 가는 이름이라 막았습니다.'));
      if (options?.all) return cb(null, list);
      cb(null, list[0].address, list[0].family);
    });
  };
  return await new Promise<SafeGetResult>((resolve, reject) => {
    // 전체 10초(이름 풀기부터 끝까지) — timeout 은 쉬는 시간만 재므로 따로 둔다(코덱스 검토)
    const total = setTimeout(() => req.destroy(new Error('10초 안에 끝나지 않았습니다.')), TIMEOUT_MS);
    const finish =
      <T>(fn: (v: T) => void) =>
      (v: T) => {
        clearTimeout(total);
        fn(v);
      };
    resolve = finish(resolve);
    reject = finish(reject);
    const req = https.request(
      {
        method: 'GET',
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        headers: { Accept: 'application/json, text/plain;q=0.8', 'User-Agent': 'ssamboard', ...headers },
        lookup,
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.destroy();
          req.destroy();
          return reject(new Error(`다른 주소로 넘기려 해서 멈췄습니다(${status}). 연결의 주소·경로를 확인하세요.`));
        }
        const parts: Buffer[] = [];
        let size = 0;
        let truncated = false;
        res.on('data', (c: Buffer) => {
          if (truncated) return;
          size += c.length;
          if (size > MAX_BYTES) {
            truncated = true;
            parts.push(c.subarray(0, c.length - (size - MAX_BYTES)));
            res.destroy();
            return resolve({ status, contentType: String(res.headers['content-type'] ?? ''), body: Buffer.concat(parts).toString('utf8'), truncated: true });
          }
          parts.push(c);
        });
        res.on('end', () => resolve({ status, contentType: String(res.headers['content-type'] ?? ''), body: Buffer.concat(parts).toString('utf8'), truncated }));
        res.on('error', (e) => !truncated && reject(e));
      },
    );
    req.on('timeout', () => req.destroy(new Error('10초 안에 답이 없었습니다.')));
    req.on('error', (e) => reject(e));
    req.end();
  });
}
