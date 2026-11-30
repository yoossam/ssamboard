import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isoSeconds } from '../src/youtube/youtube.service';

describe('유튜브 검색', () => {
  it('길이(ISO 8601)를 초로', () => {
    assert.equal(isoSeconds('PT4M13S'), 253);
    assert.equal(isoSeconds('PT1H2M3S'), 3723);
    assert.equal(isoSeconds('PT45S'), 45);
    assert.equal(isoSeconds('P1DT1S'), 86401);
    assert.equal(isoSeconds('nope'), null);
  });
});

describe('유튜브 검색(가짜 유튜브 API)', () => {
  it('안전 검색·한국어·넣을 수 있는 영상만, 길이 함께, 한도 오류는 알아듣게', async () => {
    const { YoutubeService } = await import('../src/youtube/youtube.service');
    const svc: any = new YoutubeService({} as any);
    svc.key = async () => 'AIzaTEST';
    const asked: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      asked.push(url);
      if (url.includes('/search?'))
        return new Response(JSON.stringify({ items: [{ id: { videoId: 'aaaaaaaaaaa' } }, { id: { videoId: 'bbbbbbbbbbb' } }, { id: { videoId: 'ccccccccccc' } }] }), { status: 200 });
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'aaaaaaaaaaa',
              snippet: { title: '자석 실험 <b>', channelTitle: '과학채널', publishedAt: '2024-03-01T00:00:00Z', description: '초등 3학년' },
              contentDetails: { duration: 'PT4M13S' },
              status: { embeddable: true, privacyStatus: 'public' },
            },
            { id: 'bbbbbbbbbbb', snippet: { title: '넣기 막힘' }, contentDetails: { duration: 'PT1M' }, status: { embeddable: false, privacyStatus: 'public' } },
            { id: 'ccccccccccc', snippet: { title: '비공개' }, contentDetails: { duration: 'PT1M' }, status: { embeddable: true, privacyStatus: 'unlisted' } },
          ],
        }),
        { status: 200 },
      );
    }) as any;
    try {
      const hits = await svc.search('u', '자석 실험', 5);
      assert.equal(hits.length, 1);
      assert.deepEqual({ id: hits[0].id, title: hits[0].title, length: hits[0].length, seconds: hits[0].seconds }, { id: 'aaaaaaaaaaa', title: '자석 실험 b', length: '4:13', seconds: 253 });
      assert.ok(/safeSearch=strict/.test(asked[0]) && /videoEmbeddable=true/.test(asked[0]) && /relevanceLanguage=ko/.test(asked[0]));
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }] } }), { status: 403 })) as any;
      await assert.rejects(svc.search('u', 'x'), /오늘 유튜브 검색 한도/);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('유튜브 열쇠 없이(oEmbed)', () => {
  it('넣을 수 있음·막힘·없음·모름을 가르고, 검색 결과 페이지 주소를 만든다', async () => {
    const { checkYoutube, youtubeSearchUrl } = await import('../src/youtube/youtube.service');
    const at = (status: number, body = '{}') => (async () => new Response(body, { status })) as any;
    assert.deepEqual(await checkYoutube('aaaaaaaaaaa', at(200, JSON.stringify({ title: '자석 실험', author_name: '과학채널' }))), {
      kind: 'ok',
      id: 'aaaaaaaaaaa',
      title: '자석 실험',
      channel: '과학채널',
    });
    assert.equal((await checkYoutube('aaaaaaaaaaa', at(401))).kind, 'blocked');
    assert.equal((await checkYoutube('aaaaaaaaaaa', at(404))).kind, 'missing');
    assert.equal((await checkYoutube('aaaaaaaaaaa', (async () => Promise.reject(new Error('net'))) as any)).kind, 'unknown');
    assert.equal(youtubeSearchUrl('자석 실험 초등'), 'https://www.youtube.com/results?search_query=%EC%9E%90%EC%84%9D%20%EC%8B%A4%ED%97%98%20%EC%B4%88%EB%93%B1');
  });
});

describe('유튜브 열쇠 없이 — 웹 검색 결과에서 후보(2026-11-30)', () => {
  it('검색 결과 주소 가운데 유튜브 영상만, 중복 없이, 넣을 수 있는(oEmbed 200) 것만 후보로', async () => {
    const { youtubeFromSearch } = await import('../src/youtube/youtube.service');
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      if (url.includes('BLOCKED0000')) return new Response('', { status: 401 });
      if (url.includes('MISSING0000')) return new Response('', { status: 404 });
      return new Response(JSON.stringify({ title: '자석 실험', author_name: '과학 채널' }), { status: 200 });
    }) as unknown as typeof fetch;
    const hits = await youtubeFromSearch(
      [
        { url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA' },
        { url: 'https://youtu.be/AAAAAAAAAAA' }, // 같은 영상
        { url: 'https://www.youtube.com/@somechannel' }, // 영상 아님
        { url: 'https://www.youtube.com/watch?v=BLOCKED0000' },
        { url: 'https://www.youtube.com/watch?v=MISSING0000' },
        { url: 'https://www.youtube.com/shorts/BBBBBBBBBBB' },
      ],
      5,
      f,
    );
    assert.deepEqual(
      hits.map((h) => [h.id, h.title, h.channel]),
      [
        ['AAAAAAAAAAA', '자석 실험', '과학 채널'],
        ['BBBBBBBBBBB', '자석 실험', '과학 채널'],
      ],
    );
    assert.equal(seen.length, 4); // 영상 4개만 확인(중복·채널 주소는 부르지 않음)
  });
});
