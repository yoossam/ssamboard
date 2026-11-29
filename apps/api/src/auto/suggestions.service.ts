import { Injectable } from '@nestjs/common';
import { readAutoPrefs, type SuggestionDto, type SuggestionKind } from '@jarvis/shared';
import type { UserRow } from '../auth/auth.types';
import { CommandsService } from '../ai/commands.service';
import { bad, notFound } from '../common/http';
import { Db } from '../db/db.service';

/** 쉬는 날·학사 표시라 준비할 것이 없는 일정 */
const NO_PREP = /(공휴일|휴업|방학|개교기념일|현충일|개천절|한글날|성탄|설날|추석|삼일절|광복절|어린이날|대체|재량휴|연휴|석가|신정|선거일)/;
/** 되풀이를 찾을 때 제목에서 숫자·날짜를 뗀 열쇠 */
export const recurringKey = (title: string): string =>
  title
    .replace(/[0-9]+(차|회|월|일|주|교시|학년|반)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * 오늘의 제안함(2026-11-29 세 모델 합의). 규칙 제안(AI 비용 0)은 워커가 한 시간마다 만들고, 공문 요약 제안은 DocsService 가 만든다.
 * 담으면 각 단계를 AI 와 같은 검사(CommandsService.prepare)에 다시 넣고 계획을 만든 뒤 바로 반영한다(사람이 눌렀으므로) — 되돌리기 그대로.
 */
@Injectable()
export class SuggestionsService {
  constructor(
    private readonly db: Db,
    private readonly commands: CommandsService,
  ) {}

  /** 제안함을 열 때 그 사용자 규칙을 한 시간에 한 번(드라이브판은 워커가 없다) */
  private lastRun = new Map<string, number>();
  async list(userId: string): Promise<SuggestionDto[]> {
    if (Date.now() - (this.lastRun.get(userId) ?? 0) > 3600_000) {
      this.lastRun.set(userId, Date.now());
      const u = await this.db.one<{ timezone: string; auto_prefs: unknown }>('select timezone, auto_prefs from users where id = $1', [userId]);
      if (u && readAutoPrefs(u.auto_prefs).suggest) {
        await this.eventPrep(userId).catch(() => 0);
        await this.recurring(userId, u.timezone).catch(() => 0);
      }
    }
    const rows = await this.db.query<any>("select id, kind, title, detail, calls, created_at from suggestions where user_id = $1 and status = 'new' order by created_at desc limit 50", [userId]);
    return rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
  }

  async add(userId: string, s: { kind: SuggestionKind; source_key: string; title: string; detail: string; calls: SuggestionDto['calls'] }): Promise<boolean> {
    const r = await this.db.query(
      'insert into suggestions(user_id, kind, source_key, title, detail, calls) values ($1, $2, $3, $4, $5, $6::jsonb) on conflict (user_id, source_key) do nothing returning id',
      [userId, s.kind, s.source_key.slice(0, 200), s.title.slice(0, 200), s.detail.slice(0, 1000), JSON.stringify(s.calls)],
    );
    return r.length > 0;
  }

  async dismiss(userId: string, id: string): Promise<void> {
    const r = await this.db.query("update suggestions set status = 'dismissed', decided_at = now() where id = $1 and user_id = $2 and status = 'new' returning id", [id, userId]);
    if (r.length === 0) notFound('제안');
  }

  /** 담기 — 검사 → 계획 → 반영. 바뀐 것이 없으면(이미 지난 일 등) 이유를 알린다. */
  async accept(user: UserRow, id: string) {
    // 먼저 차지한다 — 두 번 눌러도 한 번만 담긴다(코덱스 검토). 실패하면 되돌려 다시 담을 수 있게
    const row = await this.db.one<{ calls: SuggestionDto['calls']; title: string }>(
      "update suggestions set status = 'accepted', decided_at = now() where id = $1 and user_id = $2 and status = 'new' returning calls, title",
      [id, user.id],
    );
    if (!row) notFound('제안');
    try {
      return await this.acceptCalls(user, row!.calls);
    } catch (e) {
      await this.db.query("update suggestions set status = 'new', decided_at = null where id = $1 and user_id = $2", [id, user.id]);
      throw e;
    }
  }

  private async acceptCalls(user: UserRow, calls: SuggestionDto['calls']) {
    const row = { calls };
    const steps = [];
    for (const c of row.calls) {
      const prep = await this.commands.prepare(user, c.tool, c.input as Record<string, any>);
      if (!prep.ok) bad(`담지 못했어요: ${prep.error}`);
      steps.push((prep as { step: any }).step);
    }
    const proposed = await this.commands.propose(user.id, null, steps);
    return this.commands.apply(user, proposed.id);
  }

  // ── 규칙 제안(워커, AI 비용 0) ─────────────────────────────

  /** 모든 사용자에게 규칙 제안을 만든다(설정에서 끈 사람은 건너뜀). 만든 수. */
  async runRules(): Promise<number> {
    const users = await this.db.query<{ id: string; timezone: string; auto_prefs: unknown }>('select id, timezone, auto_prefs from users');
    let made = 0;
    for (const u of users) {
      if (!readAutoPrefs(u.auto_prefs).suggest) continue;
      made += await this.eventPrep(u.id);
      made += await this.recurring(u.id, u.timezone);
    }
    return made;
  }

  /** 행사 1주 전: 6~8일 뒤 시작하는 일정에 '○○ 준비' 할 일(전날 마감)을 제안 — 이미 비슷한 할 일이 있으면 건너뜀 */
  private async eventPrep(userId: string): Promise<number> {
    const events = await this.db.query<{ id: string; title: string; start_at: Date }>(
      "select id, title, start_at from events where user_id = $1 and deleted_at is null and start_at between now() + interval '6 days' and now() + interval '8 days' order by start_at limit 20",
      [userId],
    );
    let made = 0;
    for (const e of events) {
      if (NO_PREP.test(e.title)) continue;
      const name = e.title.replace(/\s+/g, ' ').trim().slice(0, 60);
      const exists = await this.db.one("select 1 as hit from tasks where user_id = $1 and deleted_at is null and title ilike '%' || $2 || '%' and created_at > now() - interval '30 days'", [
        userId,
        name,
      ]);
      if (exists) continue;
      const due = new Date(new Date(e.start_at).getTime() - 24 * 3600_000);
      if (
        await this.add(userId, {
          kind: 'event_prep',
          source_key: `prep:${e.id}`,
          title: `「${name}」 준비 할 일 넣기`,
          detail: `${fmt(e.start_at)} 일정이에요. 하루 전까지 준비할 할 일을 넣어 둘까요?`,
          calls: [{ tool: 'add_task', input: { title: `${name} 준비`, due_at: due.toISOString() } }],
        })
      )
        made++;
    }
    return made;
  }

  /**
   * 되풀이: 최근 1년 할 일·일정에서 같은 제목(숫자 뗀 것)이 주·달·해 간격으로 되풀이되면, 다음 차례가 7일 안인데 아직 없을 때 제안.
   * 주·달은 3번 이상, 해마다는 2번 이상 나왔을 때만.
   */
  private async recurring(userId: string, _tz: string): Promise<number> {
    const rows = await this.db.query<{ title: string; at: Date; kind: 'task' | 'event' }>(
      `select title, coalesce(due_at, created_at) as at, 'task' as kind from tasks where user_id = $1 and deleted_at is null and coalesce(due_at, created_at) > now() - interval '400 days'
       union all select title, start_at as at, 'event' as kind from events where user_id = $1 and deleted_at is null and start_at > now() - interval '400 days'`,
      [userId],
    );
    const groups = new Map<string, { title: string; at: number; kind: 'task' | 'event' }[]>();
    for (const r of rows) {
      const key = recurringKey(r.title);
      if (key.length < 2 || NO_PREP.test(key)) continue;
      const list = groups.get(key) ?? [];
      list.push({ title: r.title, at: new Date(r.at).getTime(), kind: r.kind });
      groups.set(key, list);
    }
    const now = Date.now();
    let made = 0;
    for (const [key, list] of groups) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.at - b.at);
      const gaps = list.slice(1).map((x, i) => (x.at - list[i].at) / 86_400_000);
      const g = median(gaps);
      const period = g >= 6 && g <= 8 ? 7 : g >= 13 && g <= 15 ? 14 : g >= 27 && g <= 32 ? 30 : g >= 350 && g <= 380 ? 365 : 0;
      if (!period || (period < 365 && list.length < 3)) continue;
      const last = list[list.length - 1];
      if (last.at > now) continue; // 다음 차례가 이미 들어 있다
      const next = last.at + period * 86_400_000;
      if (next < now - 86_400_000 || next > now + 7 * 86_400_000) continue;
      const label = period === 7 ? '매주' : period === 14 ? '격주' : period === 30 ? '매달' : '해마다';
      const iso = new Date(next).toISOString();
      if (
        await this.add(userId, {
          kind: 'recurring',
          source_key: `rec:${key}:${iso.slice(0, 10)}`,
          title: `${label} 하던 「${last.title.slice(0, 40)}」 다음 차례 넣기`,
          detail: `지난 기록 ${list.length}번을 보면 ${fmt(new Date(next))} 쯤이에요.`,
          calls: [last.kind === 'event' ? { tool: 'add_event', input: { title: last.title, start_at: iso } } : { tool: 'add_task', input: { title: last.title, due_at: iso } }],
        })
      )
        made++;
    }
    return made;
  }
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0;
};
const fmt = (d: Date) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(d));
