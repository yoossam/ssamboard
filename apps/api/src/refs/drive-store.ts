/*
 * 드라이브판 자료실 원본 보관(2026-11-29 선생님 "드라이브판은 올린 자료를 드라이브의 폴더에").
 * 내 구글 드라이브의 '쌤보드 자료실' 폴더에 올린다. 권한은 drive.file(쌤보드가 만든 파일만 — 다른 파일은 못 본다).
 * 토큰은 설정 → 연결의 구글 연결(ConnectorsService.driveToken)에서 받는다.
 */
const API = 'https://www.googleapis.com/drive/v3';
const RESUMABLE = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id';
export const DRIVE_FOLDER_NAME = '쌤보드 자료실';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

let folderCache: { token: string; id: string } | null = null;

async function ok(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new Error(`구글 드라이브 ${what} 실패(${res.status})`);
  return res;
}

async function folderId(token: string): Promise<string> {
  if (folderCache?.token === token) return folderCache.id;
  const q = encodeURIComponent(`name = '${DRIVE_FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`);
  const found: any = await (await ok(await fetch(`${API}/files?q=${q}&fields=files(id)&pageSize=1`, { headers: { Authorization: `Bearer ${token}` } }), '폴더 찾기')).json();
  let id: string | undefined = found?.files?.[0]?.id;
  if (!id) {
    const made: any = await (
      await ok(
        await fetch(`${API}/files?fields=id`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: FOLDER_MIME }),
        }),
        '폴더 만들기',
      )
    ).json();
    id = made.id as string;
  }
  folderCache = { token, id: id! };
  return id!;
}

/** 올리기 — 이어 올리기(resumable) 방식: 큰 파일(5MB 넘음)도 된다 */
export async function drivePut(token: string, name: string, mime: string, data: Uint8Array): Promise<string> {
  const parent = await folderId(token);
  const start = await ok(
    await fetch(RESUMABLE, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mime || 'application/octet-stream',
        'X-Upload-Content-Length': String(data.length),
      },
      body: JSON.stringify({ name, parents: [parent] }),
    }),
    '올리기 시작',
  );
  const at = start.headers.get('Location');
  if (!at || !at.startsWith('https://www.googleapis.com/')) throw new Error('구글 드라이브 올리기 주소를 받지 못했습니다.');
  const r: any = await (await ok(await fetch(at, { method: 'PUT', headers: { 'Content-Type': mime || 'application/octet-stream' }, body: new Blob([data as unknown as ArrayBuffer]) }), '올리기')).json();
  return r.id as string;
}

export async function driveGet(token: string, id: string): Promise<Uint8Array> {
  const res = await ok(await fetch(`${API}/files/${encodeURIComponent(id)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } }), '받기');
  return new Uint8Array(await res.arrayBuffer());
}

/** 지우기는 휴지통으로(드라이브에서 30일 안에 되살릴 수 있게) */
export async function driveTrash(token: string, id: string): Promise<void> {
  await ok(
    await fetch(`${API}/files/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }),
    '지우기',
  );
}
