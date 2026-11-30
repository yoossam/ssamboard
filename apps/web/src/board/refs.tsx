/*
 * 자료실(2026-11-29 선생님 "PDF·이미지를 끌어오면 자동 분류" → "업무·수업 모두 똑같이, 올린 자료로 바로 문서 작업·정리·기록").
 *  - 업무·수업 보드에 파일을 끌어다 놓거나(AI 입력칸 밖) 붙여넣으면(글 쓰는 칸 밖) 자료실에 저장 — 파일 하나씩(큰 교과서 PDF, 하나 95MB).
 *  - 파일 이름으로 바로 나누고, 설정에서 켜 두면 AI 가 과목·학년·단원(사업)·종류·두 줄 요약 — 그림·스캔본은 그림 속 글자도(refs.service.ts).
 *  - 쓰기: 글이 있는 자료는 AI 가 자료실에서 찾아 쪽을 읽고(find_materials·read_material), 그림·스캔본은 원본을 AI 창에 붙인다.
 *  - 드라이브판: 원본은 내 구글 드라이브 '쌤보드 자료실' 폴더(구글 연결이 있을 때).
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { REF_AREA_LABEL, REF_CHUNK_BYTES, REF_KIND_LABEL, REF_KINDS, REF_MAX_BYTES, REF_MAX_BYTES_LOCAL, SUBJECTS, type RefArea, type RefDto, type RefKind } from '@jarvis/shared';
import { Icon } from '../components/Icon';
import { Button, Empty, Sheet, Tag } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { queryClient } from '../lib/data';
import { LOCAL_TRACK } from '../lib/edition';
import { shrinkImage } from '../lib/images';
import { useApp } from '../lib/store';

const KEY = ['refs'] as const;
export const useRefs = () => useQuery({ queryKey: KEY, queryFn: () => api.get<RefDto[]>('/refs') });
const reload = () => queryClient.invalidateQueries({ queryKey: KEY });
const ACCEPT = /\.(pdf|png|jpe?g|gif|webp|hwp|hwpx|docx|pptx|xlsx|txt|md)$/i;
const MAX = LOCAL_TRACK ? REF_MAX_BYTES_LOCAL : REF_MAX_BYTES;
const mb = (n: number) => (n >= 1024 * 1024 * 1024 ? `${Math.round(n / 1024 / 1024 / 1024)}GB` : `${Math.round(n / 1024 / 1024)}MB`);

/**
 * 파일 하나 올리기. 서버판의 큰 파일은 20MB 조각으로 나눠 올린다(앞단 Cloudflare 가 요청 하나를 100MB 까지만 받는다 — 교과서 PDF 150MB+).
 * 드라이브판(브라우저 안)과 작은 파일은 한 번에.
 */
export async function uploadOne(f: File, progress: (pct: number) => void): Promise<RefDto> {
  if (LOCAL_TRACK || f.size <= REF_CHUNK_BYTES) {
    const form = new FormData();
    form.append('file', f, f.name);
    return api.post<RefDto>('/refs', form);
  }
  const s = await api.post<{ id: string; chunk: number }>('/refs/chunks', { name: f.name, size: f.size });
  for (let at = 0; at < f.size; at += s.chunk) {
    const form = new FormData();
    form.append('offset', String(at));
    form.append('file', f.slice(at, at + s.chunk), 'part');
    // 잠깐 끊겨도 한 번 더(같은 자리부터)
    await api.post(`/refs/chunks/${s.id}`, form).catch(() => api.post(`/refs/chunks/${s.id}`, form));
    progress(Math.min(99, Math.round(((at + s.chunk) / f.size) * 100)));
  }
  progress(100);
  return api.post<RefDto>(`/refs/chunks/${s.id}/finish`, {});
}

/** 파일들을 자료실에 올린다(하나씩). 넣을 수 없는 것은 이유를 알린다 */
export async function uploadRefs(files: File[]): Promise<void> {
  const { toast, open } = useApp.getState();
  const ok = files.filter((f) => ACCEPT.test(f.name) && f.size <= MAX && f.size > 0);
  const skipped = files.filter((f) => !ok.includes(f));
  if (skipped.length > 0) toast(`넣지 못한 파일 ${skipped.length}개 — PDF·그림·한글·워드·파워포인트·엑셀·글, 하나 ${mb(MAX)}까지예요.`, 'error');
  if (ok.length === 0) return;
  toast(`자료실에 넣는 중… (${ok.length}개)`);
  let done = 0;
  for (const f of ok.slice(0, 20)) {
    try {
      await uploadOne(f, (pct) => pct < 100 && f.size > REF_CHUNK_BYTES && toast(`${f.name} 올리는 중… ${pct}%`));
      done++;
    } catch (e) {
      toast(`${f.name}: ${errorMessage(e)}`, 'error');
    }
  }
  await reload();
  if (done > 0) {
    toast(`자료실에 ${done}개 넣었어요 — 자동으로 분류해요`);
    if (!useApp.getState().panels.some((p) => p.kind === 'refs')) open({ kind: 'refs' });
  }
  // AI 분류가 끝나면 다시 읽는다(뒤에서 돈다)
  setTimeout(() => void reload(), 8000);
  setTimeout(() => void reload(), 25000);
}

/** 업무·수업 보드에서 끌어다 놓기·붙여넣기를 받는다. AI 창·입력칸이 먼저 받은 것(preventDefault)과 글 쓰는 칸은 건드리지 않는다 */
export function RefDropZone() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      if (hasFiles(e) && !e.defaultPrevented) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();
      void uploadRefs(Array.from(e.dataTransfer?.files ?? []));
    };
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, [contenteditable="true"]') || e.defaultPrevented)) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length === 0) return;
      e.preventDefault();
      void uploadRefs(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);
  if (!over) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-accent/10 p-6" data-ref-drop>
      <div className="rounded-3xl border-4 border-dashed border-accent bg-card px-10 py-8 text-center shadow-xl">
        <Icon name="archive" size={36} className="mx-auto text-accent" />
        <p className="mt-2 text-xl font-bold">놓으면 자료실에 넣어요</p>
        <p className="mt-1 text-sm text-sub">PDF·사진·한글·워드·파워포인트 — 종류·과목·단원(사업)으로 자동 분류(하나 {mb(MAX)}까지). 이 대화에만 붙이려면 아래 입력칸에 놓으세요.</p>
      </div>
    </div>
  );
}

/** 자료를 AI 창에 넘긴다 — 글이 있으면 자료실에서 읽게, 없으면 원본을 붙인다 */
async function useWithAi(r: RefDto, ask: string): Promise<void> {
  const { openAi, toast, close } = useApp.getState();
  const draft = `자료실의 「${r.name}」(id: ref:${r.id})로 ${ask} — `;
  if (r.has_text) {
    close();
    return openAi(draft);
  }
  try {
    const f = await api.get<{ name: string; mime: string; data: string }>(`/refs/${r.id}/file`);
    const bytes = Math.floor((f.data.length * 3) / 4);
    if (f.mime.startsWith('image/')) {
      const blob = await (await fetch(`data:${f.mime};base64,${f.data}`)).blob();
      const img = await shrinkImage(new File([blob], f.name, { type: f.mime }));
      close();
      return openAi(draft, undefined, [img]);
    }
    if (bytes > 10 * 1024 * 1024) return toast('글자가 없는 큰 파일(스캔본)이라 AI 에 붙일 수 없어요. 필요한 쪽만 PDF 로 나눠 다시 넣어 주세요.', 'error');
    close();
    openAi(draft, undefined, [], [{ id: r.id, name: f.name, data: f.data }]);
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

async function openOriginal(r: RefDto): Promise<void> {
  // 서버판은 파일 그대로 새 창으로(큰 교과서도 — base64 로 바꾸지 않는다)
  if (!LOCAL_TRACK) {
    window.open(`/api/refs/${r.id}/raw`, '_blank', 'noopener');
    return;
  }
  try {
    const f = await api.get<{ name: string; mime: string; data: string }>(`/refs/${r.id}/file`);
    const blob = await (await fetch(`data:${f.mime || 'application/octet-stream'};base64,${f.data}`)).blob();
    const url = URL.createObjectURL(blob);
    if (f.mime === 'application/pdf' || f.mime.startsWith('image/')) window.open(url, '_blank', 'noopener');
    else {
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    useApp.getState().toast(errorMessage(e), 'error');
  }
}

function RefRow({ r }: { r: RefDto }) {
  const toast = useApp((s) => s.toast);
  const [edit, setEdit] = useState(false);
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      await reload();
      toast(msg);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const patch = (b: Partial<Pick<RefDto, 'kind' | 'subject' | 'grade' | 'unit' | 'area'>>) => void act(() => api.patch(`/refs/${r.id}`, b), '고쳤어요');
  const sel = 'h-7 rounded-md border bg-card px-1.5 text-xs';
  return (
    <li className="rounded-xl bg-ground p-2.5 text-sm" data-ref>
      <div className="flex items-center gap-2">
        <Icon name={r.kind === 'photo' ? 'image' : 'clip'} size={16} className="shrink-0 text-accent" />
        <button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => void openOriginal(r)} title="원본 열기">
          {r.name}
        </button>
        <Tag>{REF_AREA_LABEL[r.area]}</Tag>
        <Tag tone="accent">{REF_KIND_LABEL[r.kind]}</Tag>
        {!r.has_text && <Tag>글 없음(그림·스캔)</Tag>}
        {r.in_drive && <Tag>내 드라이브</Tag>}
        {!r.ai && <Tag>이름으로 분류</Tag>}
      </div>
      {r.summary && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-sub">{r.summary}</p>}
      {r.keywords.length > 0 && <p className="mt-0.5 truncate text-xs text-accent">{r.keywords.map((k) => `#${k}`).join(' ')}</p>}
      {edit && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <select className={sel} value={r.area} onChange={(e) => patch({ area: e.target.value as RefArea })} aria-label="업무·수업">
            <option value="work">업무</option>
            <option value="class">수업</option>
          </select>
          <select className={sel} value={r.kind} onChange={(e) => patch({ kind: e.target.value as RefKind })} aria-label="종류">
            {REF_KINDS.map((k) => (
              <option key={k} value={k}>
                {REF_KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <select className={sel} value={r.subject} onChange={(e) => patch({ subject: e.target.value })} aria-label="과목">
            <option value="">과목 없음</option>
            {SUBJECTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select className={sel} value={r.grade} onChange={(e) => patch({ grade: e.target.value })} aria-label="학년">
            <option value="">학년 없음</option>
            {[1, 2, 3, 4, 5, 6].map((g) => (
              <option key={g}>{`${g}학년`}</option>
            ))}
          </select>
          <input className={`${sel} w-32`} defaultValue={r.unit} placeholder="단원·사업" aria-label="단원·사업" onBlur={(e) => e.target.value !== r.unit && patch({ unit: e.target.value })} />
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {r.area === 'class' ? (
          <>
            <Button icon="image" tone="primary" onClick={() => void useWithAi(r, '수업자료 만들어 줘')}>
              수업자료로
            </Button>
            <Button icon="check" onClick={() => void useWithAi(r, '퀴즈 5문제 만들어 줘')}>
              퀴즈로
            </Button>
          </>
        ) : (
          <>
            <Button icon="edit" tone="primary" onClick={() => void useWithAi(r, '문서를 만들어 줘(보고서·계획서·안내문 중 알맞게)')}>
              문서로 만들기
            </Button>
            <Button icon="memo" onClick={() => void useWithAi(r, '핵심을 정리해서 메모(사업이면 사업 기록)로 남겨 줘')}>
              정리해 기록
            </Button>
          </>
        )}
        <Button icon="sparkle" onClick={() => void useWithAi(r, '')}>
          AI 에게 붙이기
        </Button>
        <span className="flex-1" />
        <button type="button" className="text-xs text-sub hover:text-accent" onClick={() => setEdit((x) => !x)}>
          분류 고치기
        </button>
        <button type="button" className="text-xs text-sub hover:text-accent" onClick={() => void act(() => api.post(`/refs/${r.id}/classify`, {}), 'AI 가 다시 분류했어요')}>
          AI 다시 분류
        </button>
        <button
          type="button"
          className="text-xs text-sub hover:text-danger"
          onClick={() => window.confirm(`「${r.name}」를 자료실에서 지울까요? 원본 파일도 지워집니다.`) && void act(() => api.del(`/refs/${r.id}`), '지웠어요')}
        >
          지우기
        </button>
      </div>
    </li>
  );
}

/** 자료실 — 업무·수업, 과목·학년·단원별, 종류로 거르기 */
export function RefsPanel() {
  const close = useApp((s) => s.close);
  const board = useApp((s) => s.boardKind);
  const { data = [], isLoading } = useRefs();
  const [area, setArea] = useState<RefArea | ''>(board);
  const [kind, setKind] = useState<RefKind | ''>('');
  const [q, setQ] = useState('');
  const list = data.filter((r) => (!area || r.area === area) && (!kind || r.kind === kind) && (!q || [r.name, r.unit, r.summary, ...r.keywords].join(' ').includes(q)));
  const groups = new Map<string, RefDto[]>();
  for (const r of list) {
    const k = [area ? '' : REF_AREA_LABEL[r.area], r.subject, r.grade, r.unit].filter(Boolean).join(' · ') || '단원·사업 없음';
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    void uploadRefs(files);
  };
  return (
    <Sheet title="자료실" icon="archive" onClose={close} width={860} tall>
      <div className="space-y-3 p-4" data-refs>
        <div className="rounded-xl border-2 border-dashed border-accent/40 bg-tint/40 p-3 text-sm">
          <p className="font-bold">업무·수업 보드 아무 데나 파일을 끌어다 놓으세요</p>
          <p className="mt-0.5 text-xs leading-relaxed text-sub">
            계획서·보고서·양식·교과서·지도서·활동지·사진을 넣으면 종류·과목·단원(사업)으로 나눠 둡니다(하나 {mb(MAX)}까지, 붙여넣기도 돼요). AI 에게 "작년 정보 교육 계획서 내용으로 결과 보고서 써 줘",
            "자석 단원 자료로 수업자료 만들어 줘"라고 하면 자료실과 공문 붙임에서 찾아 읽고 바로 만듭니다.
          </p>
          {LOCAL_TRACK && (
            <p className="mt-1 text-xs leading-relaxed text-accent">
              드라이브판: 설정 → 연결에서 구글을 연결해 두면 원본이 내 구글 드라이브 '쌤보드 자료실' 폴더에 보관돼요. 연결 없이 올리면 새로 고칠 때 원본은 사라지고 뽑은 글만 남아요.
            </p>
          )}
          <label className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-full bg-accent px-3 py-1 text-xs font-bold text-white">
            <Icon name="plus" size={14} />
            파일 고르기
            <input type="file" multiple className="sr-only" onChange={pick} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(['', 'work', 'class'] as const).map((a) => (
            <button key={a || 'all'} type="button" onClick={() => setArea(a)} className={`h-8 rounded-full px-3 text-sm ${area === a ? 'bg-accent font-bold text-white' : 'bg-ground text-sub'}`}>
              {a ? REF_AREA_LABEL[a] : '업무+수업'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            className="h-8 min-w-40 flex-1 rounded-full border bg-card px-3 text-sm"
            placeholder="이름·단원·핵심어로 찾기"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="자료 찾기"
          />
          {(['', ...REF_KINDS] as const).map((k) => (
            <button key={k || 'all'} type="button" onClick={() => setKind(k)} className={`h-7 rounded-full px-2.5 text-xs ${kind === k ? 'bg-accent font-bold text-white' : 'bg-ground text-sub'}`}>
              {k ? REF_KIND_LABEL[k] : '전체'}
            </button>
          ))}
        </div>
        {isLoading ? (
          <Empty>불러오는 중</Empty>
        ) : list.length === 0 ? (
          <Empty>{data.length === 0 ? '아직 자료가 없어요. 보드에 PDF·사진·한글 파일을 끌어다 놓아 보세요.' : '맞는 자료가 없어요'}</Empty>
        ) : (
          [...groups].map(([k, rows]) => (
            <section key={k}>
              <h3 className="mb-1.5 text-sm font-bold text-accent">
                {k} <span className="font-normal text-sub">({rows.length})</span>
              </h3>
              <ul className="space-y-1.5">
                {rows.map((r) => (
                  <RefRow key={r.id} r={r} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </Sheet>
  );
}

/** AI 창에 바로 붙이기엔 큰 파일(10MB 넘음) */
export const TOO_BIG_TO_ATTACH = 10 * 1024 * 1024;
/**
 * AI 창에 놓은 큰 파일(교과서 PDF 등)은 자료실에 넣고, AI 가 필요한 쪽만 찾아 읽게 요청 글에 자료 주소를 붙인다
 * (2026-11-30 선생님 "PDF 첨부하면 자꾸 에러" — 10MB 넘는 PDF 는 AI 창에 붙일 수 없었다).
 */
export async function bigFilesToRefs(files: File[]): Promise<string> {
  const { toast } = useApp.getState();
  const lines: string[] = [];
  for (const f of files) {
    toast(`${f.name}: 커서 자료실에 넣고 AI 가 필요한 쪽만 읽게 할게요…`);
    try {
      const r = await uploadOne(f, (pct) => pct < 100 && f.size > REF_CHUNK_BYTES && toast(`${f.name} 올리는 중… ${pct}%`));
      lines.push(`자료실의 「${r.name}」(id: ref:${r.id})`);
    } catch (e) {
      toast(`${f.name}: ${errorMessage(e)}`, 'error');
    }
  }
  await reload();
  return lines.length ? `${lines.join(', ')} 자료를 보고 ` : '';
}
