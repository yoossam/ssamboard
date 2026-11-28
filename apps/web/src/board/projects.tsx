/*
 * 사업 카드 블록·사업 창(할 일의 '담당 사업'과 이름을 구분 — 2026-11-29 UX 합의 2)(2026-11-29 학교 업무 흐름 ②, 세 모델 합의 D).
 * 사업 카드 = 계획서에서 뽑은 항목(근거와 함께) + 진행 기록. 기록 더하기·지우기는 바로, 카드 만들기·고치기는 AI(계획 → 승인).
 * [보고서 초안]은 AI 창으로 — 기록만 근거로 쓰고 없는 수치는 [확인 필요](서버 규칙 15).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BlockDto, ProjectDto } from '@jarvis/shared';
import { Icon } from '../components/Icon';
import { Button, Empty, Notice, Sheet, Tag, inputClass } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { queryClient } from '../lib/data';
import { useApp } from '../lib/store';

const KEY = ['projects'] as const;
export const useProjects = () => useQuery({ queryKey: KEY, queryFn: () => api.get<ProjectDto[]>('/projects') });
const reload = () => queryClient.invalidateQueries({ queryKey: KEY });

export function ProjectsBody(_: { block: BlockDto }) {
  const { data, isLoading } = useProjects();
  const open = useApp((s) => s.open);
  const openAi = useApp((s) => s.openAi);
  const list = data ?? [];
  if (isLoading) return <Empty>불러오는 중</Empty>;
  if (list.length === 0)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-sub" data-projects-block>
        <p>아직 사업 카드가 없어요. 사업 계획서를 AI 창에 첨부하고 "사업 카드 만들어 줘"라고 하세요.</p>
        <Button icon="sparkle" onClick={() => openAi('첨부한 사업 계획서로 사업 카드 만들어 줘')}>
          계획서로 만들기
        </Button>
      </div>
    );
  return (
    <ul className="h-full space-y-1.5 overflow-y-auto p-2" data-projects-block>
      {list.map((p) => {
        const last = p.logs.at(-1);
        return (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => open({ kind: 'project', projectId: p.id })}
              className="flex w-full items-center gap-2 rounded-xl border bg-card px-3 py-2 text-left hover:border-accent hover:bg-tint"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{p.name}</span>
                <span className="block truncate text-xs text-sub">
                  기록 {p.logs.length}개{last ? ` · 마지막 ${last.on}` : ''}
                </span>
              </span>
              {p.status === 'done' && <Tag>끝남</Tag>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function ProjectPanel({ projectId }: { projectId: string }) {
  const close = useApp((s) => s.close);
  const toast = useApp((s) => s.toast);
  const openAi = useApp((s) => s.openAi);
  const { data } = useProjects();
  const p = data?.find((x) => x.id === projectId);
  const [on, setOn] = useState(new Date().toISOString().slice(0, 10));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!p)
    return (
      <Sheet title="사업" icon="archive" onClose={close}>
        <Empty>사업을 찾을 수 없어요.</Empty>
      </Sheet>
    );
  const add = async () => {
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/logs`, { on, text });
      setText('');
      await reload();
      toast('기록을 더했어요');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      await reload();
      toast(msg);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <Sheet title={p.name} icon="archive" onClose={close} width={880} tall>
      <div className="space-y-4 p-4" data-project-panel>
        <div className="flex flex-wrap gap-2">
          <Button
            icon="sparkle"
            tone="primary"
            onClick={() => {
              close();
              openAi(`"${p.name}" 사업 결과 보고서 초안 써 줘 — 진행 기록만 근거로, 없는 수치는 [확인 필요]로`);
            }}
          >
            보고서 초안
          </Button>
          <Button
            icon="edit"
            onClick={() => {
              close();
              openAi(`"${p.name}" 사업 카드 고쳐 줘 — `);
            }}
          >
            AI 로 고치기
          </Button>
          <Button
            icon={p.status === 'done' ? 'undo' : 'check'}
            onClick={() => void run(() => api.patch(`/projects/${p.id}`, { status: p.status === 'done' ? 'active' : 'done' }), p.status === 'done' ? '진행 중으로 바꿨어요' : '끝남으로 바꿨어요')}
          >
            {p.status === 'done' ? '다시 진행 중' : '끝남으로'}
          </Button>
        </div>
        {p.summary && <p className="leading-relaxed whitespace-pre-wrap">{p.summary}</p>}
        {p.fields.length > 0 && (
          <div className="overflow-hidden rounded-xl border">
            <table className="w-full text-sm">
              <tbody>
                {p.fields.map((f, i) => (
                  <tr key={i} className="border-b border-rule last:border-0 align-top">
                    <th className="w-32 bg-ground px-3 py-2 text-left font-medium text-sub">{f.label}</th>
                    <td className="px-3 py-2">
                      {f.value || <span className="text-danger">빈칸 — 확인 필요</span>}
                      {f.evidence && <p className="mt-0.5 text-xs text-sub">근거: “{f.evidence}”</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <section>
          <h3 className="mb-2 text-sm font-bold text-accent">진행 기록 {p.logs.length}개</h3>
          <div className="mb-2 grid gap-2 sm:grid-cols-[9rem_1fr_auto]">
            <input type="date" value={on} onChange={(e) => setOn(e.target.value)} className={inputClass} aria-label="날짜" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              className={inputClass}
              placeholder="한 일·결과·참여 인원 등 사실 한 줄"
              aria-label="기록"
              onKeyDown={(e) => e.key === 'Enter' && text.trim() && void add()}
            />
            <Button icon="plus" disabled={busy || !text.trim()} onClick={() => void add()}>
              더하기
            </Button>
          </div>
          {p.logs.length === 0 ? (
            <Notice tone="info">기록이 쌓이면 보고서를 이 기록만 근거로 써요.</Notice>
          ) : (
            <ul className="space-y-1">
              {[...p.logs].reverse().map((l) => (
                <li key={l.id} className="flex items-start gap-2 rounded-lg bg-ground px-3 py-2 text-sm">
                  <span className="shrink-0 font-medium text-sub tabular-nums">{l.on}</span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap">{l.text}</span>
                  <button type="button" aria-label="기록 지우기" className="shrink-0 text-sub hover:text-danger" onClick={() => void run(() => api.del(`/projects/logs/${l.id}`), '기록을 지웠어요')}>
                    <Icon name="trash" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Sheet>
  );
}
