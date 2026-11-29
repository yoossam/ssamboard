/*
 * AI 작업 보관소(2026-11-29 선생님 "지금 CLI 에서 작업하는 것처럼"). AI 요청 하나를 서버에서 끝까지 돌리고, 그동안 생긴 일(글·단계·계획)을 차례로 모아 둔다.
 *  - 화면 연결이 끊겨도(창을 닫거나 휴대폰이 잠들어도) 작업은 계속된다. 다시 붙으면 받은 데까지의 다음 일부터 이어 받는다.
 *  - 멈추기는 선생님이 [멈추기]를 누를 때만(cancel). 끝난 작업은 30분 뒤 지운다.
 *  - 서버 메모리에만 둔다 — 서버를 다시 켜면(배포) 진행 중인 작업은 사라진다(끝난 답은 대화 기록에 저장돼 있다).
 */
import { randomBytes } from 'node:crypto';

type Listener = (event: unknown, index: number) => void;

interface Job {
  id: string;
  userId: string;
  conversationId?: string;
  events: unknown[];
  listeners: Set<Listener>;
  done: boolean;
  abort: AbortController;
  startedAt: number;
  endedAt?: number;
}

const jobs = new Map<string, Job>();
/** 한 작업이 모아 둘 수 있는 일의 수(글 조각 포함) */
const MAX_EVENTS = 50_000;
/** 사용자당 동시에 도는 작업 */
const MAX_RUNNING = 2;

function sweep(): void {
  const now = Date.now();
  for (const [id, j] of jobs) if (j.done && j.endedAt && now - j.endedAt > 30 * 60_000) jobs.delete(id);
}

export function runningJobs(userId: string): number {
  return [...jobs.values()].filter((j) => j.userId === userId && !j.done).length;
}

/** 작업을 시작한다. run 은 emit 으로 일을 알리고 signal 로 멈춘다. 돌려준 id 로 이어 받는다. */
export function startJob(userId: string, run: (emit: (event: unknown) => void, signal: AbortSignal) => Promise<void>, onError: (e: unknown) => unknown): string {
  sweep();
  if (runningJobs(userId) >= MAX_RUNNING) throw Object.assign(new Error('이미 AI 작업이 두 개 돌고 있어요. 끝난 뒤 다시 시켜 주세요.'), { status: 429 });
  const job: Job = { id: randomBytes(12).toString('hex'), userId, events: [], listeners: new Set(), done: false, abort: new AbortController(), startedAt: Date.now() };
  jobs.set(job.id, job);
  const emit = (event: unknown) => {
    if (job.done) return;
    if ((event as any)?.type === 'done') job.conversationId = (event as any).conversation_id;
    if (job.events.length >= MAX_EVENTS) return;
    job.events.push(event);
    const i = job.events.length - 1;
    for (const l of job.listeners) l(event, i);
  };
  emit({ type: 'job', id: job.id });
  void run(emit, job.abort.signal)
    .catch((e) => {
      if (!job.abort.signal.aborted) emit(onError(e));
    })
    .finally(() => {
      job.done = true;
      job.endedAt = Date.now();
      for (const l of job.listeners) l({ type: 'end' }, -1);
      job.listeners.clear();
    });
  return job.id;
}

/** from 번째 일부터 받는다(지난 것은 바로, 새 것은 생길 때마다). 끝나면 onEnd. 돌려준 함수로 그만 받는다(작업은 계속). */
export function followJob(userId: string, id: string, from: number, onEvent: (event: unknown) => void, onEnd: () => void): (() => void) | null {
  const job = jobs.get(id);
  if (!job || job.userId !== userId) return null;
  for (let i = Math.max(0, from); i < job.events.length; i++) onEvent(job.events[i]);
  if (job.done) {
    onEnd();
    return () => undefined;
  }
  const l: Listener = (event, index) => {
    if (index < 0) return onEnd();
    if (index >= from) onEvent(event);
  };
  job.listeners.add(l);
  return () => job.listeners.delete(l);
}

export function cancelJob(userId: string, id: string): boolean {
  const job = jobs.get(id);
  if (!job || job.userId !== userId || job.done) return false;
  job.abort.abort();
  return true;
}

/** 이 사용자가 지금 돌리는 작업(새로 고친 화면이 이어 붙을 수 있게) */
export function activeJobs(userId: string): { id: string; conversation_id?: string; started_at: string }[] {
  return [...jobs.values()].filter((j) => j.userId === userId && !j.done).map((j) => ({ id: j.id, conversation_id: j.conversationId ?? convOf(j), started_at: new Date(j.startedAt).toISOString() }));
}

function convOf(j: Job): string | undefined {
  for (const e of j.events) if ((e as any)?.type === 'conversation') return (e as any).id;
  return undefined;
}
