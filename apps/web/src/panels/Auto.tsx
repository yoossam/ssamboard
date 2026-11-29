/*
 * 오늘의 제안함·이번 주 한눈에(2026-11-29 세 모델 합의).
 * 제안: 규칙(행사 1주 전·되풀이)과 공문 도착 요약이 만든 것 — [담기]는 AI 와 같은 검사를 거쳐 바로 반영(되돌리기), [넘기기]는 지움.
 * 이번 주: 남은 할 일·다가오는 일정·새 공문·제안을 AI 없이 모아 보인다.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SUGGESTION_KIND_LABEL, type DocDto, type SuggestionDto } from '@jarvis/shared';
import { Icon } from '../components/Icon';
import { Button, Empty, Notice, Sheet, Tag } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { queryClient, refresh, useEvents, useTasks } from '../lib/data';
import { dayKey, dueLabel, shortWhen } from '../lib/format';
import { showOnBoard } from '../lib/results';
import { useApp } from '../lib/store';

const KEY = ['suggestions'] as const;
export const useSuggestions = () => useQuery({ queryKey: KEY, queryFn: () => api.get<SuggestionDto[]>('/suggestions'), refetchInterval: 30 * 60_000 });

export function SuggestionsPanel() {
  const close = useApp((s) => s.close);
  const toast = useApp((s) => s.toast);
  const { data = [], isLoading } = useSuggestions();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (s: SuggestionDto, what: 'accept' | 'dismiss') => {
    setBusy(s.id);
    try {
      const r = await api.post<any>(`/suggestions/${s.id}/${what}`, {});
      await Promise.all([queryClient.invalidateQueries({ queryKey: KEY }), refresh()]);
      if (what === 'accept') {
        toast('담았어요 · 처리 결과에서 되돌릴 수 있어요');
        if (r?.touched) showOnBoard(r, false);
      }
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const all = async () => {
    for (const s of data) await act(s, 'accept');
  };
  return (
    <Sheet title="오늘의 제안" icon="sparkle" onClose={close} width={640} tall>
      <div className="space-y-3 p-4" data-suggestions>
        <p className="text-sm text-sub">쌤보드가 일정·기록을 보고 미리 챙긴 것이에요. [담기]를 눌러야 들어가고, 처리 결과에서 되돌릴 수 있어요. 설정 → AI 기능에서 끌 수 있어요.</p>
        {isLoading ? (
          <Empty>불러오는 중</Empty>
        ) : data.length === 0 ? (
          <Empty>지금은 제안이 없어요</Empty>
        ) : (
          <>
            {data.map((s) => (
              <article key={s.id} className="rounded-xl border bg-card p-3">
                <div className="flex items-start gap-2">
                  <Tag tone="accent" className="shrink-0">
                    {SUGGESTION_KIND_LABEL[s.kind]}
                  </Tag>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{s.title}</p>
                    {s.detail && <p className="mt-0.5 text-sm leading-relaxed whitespace-pre-wrap text-sub">{s.detail}</p>}
                    <ul className="mt-1 list-disc pl-5 text-sm">
                      {s.calls.map((c, i) => (
                        <li key={i}>
                          {String((c.input as any).title ?? c.tool)}
                          {(c.input as any).due_at ? ` · ${dueLabel(String((c.input as any).due_at))}` : (c.input as any).start_at ? ` · ${shortWhen(String((c.input as any).start_at))}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="mt-2 flex justify-end gap-1.5">
                  <Button icon="close" disabled={busy !== null} onClick={() => void act(s, 'dismiss')}>
                    넘기기
                  </Button>
                  <Button icon="check" tone="primary" disabled={busy !== null} onClick={() => void act(s, 'accept')}>
                    {busy === s.id ? '담는 중…' : '담기'}
                  </Button>
                </div>
              </article>
            ))}
            {data.length > 1 && (
              <div className="flex justify-end">
                <Button icon="check" disabled={busy !== null} onClick={() => void all()}>
                  모두 담기({data.length})
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

/** 이번 주 한눈에 — AI 없이(읽기만) */
export function WeekPanel() {
  const close = useApp((s) => s.close);
  const open = useApp((s) => s.replace);
  const { data: tasks = [] } = useTasks();
  const { data: events = [] } = useEvents();
  const { data: docs = [] } = useQuery({ queryKey: ['docs'], queryFn: () => api.get<DocDto[]>('/docs') });
  const { data: sugg = [] } = useSuggestions();
  const now = Date.now();
  const week = now + 7 * 86_400_000;
  const open_ = tasks.filter((t) => t.status === 'open' && t.due_at);
  const overdue = open_.filter((t) => Date.parse(t.due_at!) < now);
  const soon = open_.filter((t) => Date.parse(t.due_at!) >= now && Date.parse(t.due_at!) < week).sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
  const evs = events.filter((e) => Date.parse(e.start_at) >= now - 3600_000 && Date.parse(e.start_at) < week).sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  const newDocs = docs.filter((d) => d.status === 'new' || d.status === 'doing');
  const Section = ({ title, n, children }: { title: string; n: number; children: React.ReactNode }) => (
    <section>
      <h3 className="mb-1.5 text-sm font-bold text-accent">
        {title} {n}
      </h3>
      {n === 0 ? <p className="text-sm text-sub">없어요</p> : <ul className="space-y-1">{children}</ul>}
    </section>
  );
  const Row = ({ left, right, tone }: { left: string; right: string; tone?: 'danger' }) => (
    <li className="flex items-center gap-2 rounded-lg bg-ground px-2.5 py-1.5 text-sm">
      <span className="min-w-0 flex-1 truncate">{left}</span>
      <span className={`shrink-0 text-xs ${tone === 'danger' ? 'font-bold text-danger' : 'text-sub'}`}>{right}</span>
    </li>
  );
  return (
    <Sheet title="이번 주 한눈에" icon="calendar" onClose={close} width={720} tall>
      <div className="space-y-4 p-4" data-week>
        {sugg.length > 0 && (
          <Notice tone="info">
            쌤보드가 챙긴 제안이 {sugg.length}개 있어요.{' '}
            <button type="button" className="font-bold underline" onClick={() => open({ kind: 'suggestions' })}>
              제안 보기
            </button>
          </Notice>
        )}
        <Section title="마감 지난 할 일" n={overdue.length}>
          {overdue.map((t) => (
            <Row key={t.id} left={t.title} right={dueLabel(t.due_at!)} tone="danger" />
          ))}
        </Section>
        <Section title="이번 주 마감" n={soon.length}>
          {soon.map((t) => (
            <Row key={t.id} left={t.title} right={dueLabel(t.due_at!)} />
          ))}
        </Section>
        <Section title="이번 주 일정" n={evs.length}>
          {evs.map((e) => (
            <Row key={e.id} left={e.title} right={`${dayKey(e.start_at).slice(5)} ${shortWhen(e.start_at).split(' ').slice(-1)[0] ?? ''}`} />
          ))}
        </Section>
        <Section title="처리할 공문" n={newDocs.length}>
          {newDocs.map((d) => (
            <Row key={d.id} left={d.title} right={d.deadline ? `마감 ${d.deadline.slice(5)}` : d.status === 'new' ? '새로' : '처리 중'} />
          ))}
        </Section>
        <p className="flex items-center gap-1 text-xs text-sub">
          <Icon name="info" size={12} /> AI 없이 보드 자료로만 모았어요.
        </p>
      </div>
    </Sheet>
  );
}
