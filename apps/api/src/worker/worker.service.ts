import { SuggestionsService } from '../auto/suggestions.service';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { TRASH_DAYS, DOC_KEEP_DAYS, readAutoPrefs } from '@jarvis/shared';
import { unlink } from 'node:fs/promises';
import { formatWhen } from '../ai/commands.service';
import { config } from '../config';
import { ConnectorsService } from '../connectors/connectors.service';
import { Db } from '../db/db.service';
import { NotificationsService } from '../notifications/notifications.service';

/** 일정 시작 몇 분 전에 알릴지(NTF-1 기본 10분). */
const REMIND_MINUTES = 10;
const TICK_MS = 60_000;
const HOURLY_MS = 60 * 60_000;
/** 같은 DB를 보는 서버가 둘이어도 워커는 한 곳에서만 돌게 하는 잠금 번호. */
const LOCK_KEY = 728_190_331;

/**
 * 같은 서버에서 도는 워커(6장). 1분마다 깨어나 알림을 만들고 연결된 시트를 동기화하며,
 * 1시간마다 휴지통과 지난 세션을 정리한다.
 * PRD는 PostgreSQL 기반 큐(pg-boss 또는 동급)를 들었는데, 작업이 모두 "때가 된 것을 찾아 처리"하는 꼴이라
 * 큐 테이블 없이 주기 실행 + advisory lock으로 구현했다. 처리 여부는 각 행(reminded_at, last_synced_at)에 남는다.
 */
@Injectable()
export class WorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Worker');
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastHourly = 0;

  constructor(
    private readonly db: Db,
    private readonly notifications: NotificationsService,
    private readonly connectors: ConnectorsService,
    private readonly suggestions: SuggestionsService,
  ) {}

  onModuleInit(): void {
    if (!config.workerEnabled) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 5_000).unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const client = await this.db.pool.connect().catch(() => null);
    if (!client) {
      this.running = false;
      return;
    }
    try {
      const got = await client.query('select pg_try_advisory_lock($1) as ok', [LOCK_KEY]);
      if (!got.rows[0]?.ok) return;
      try {
        await this.step('task reminders', () => this.taskReminders());
        await this.step('event reminders', () => this.eventReminders());
        await this.step('sheet sync', () => this.sheetSync());
        if (Date.now() - this.lastHourly >= HOURLY_MS) {
          this.lastHourly = Date.now();
          await this.step('cleanup', () => this.cleanup());
          // 규칙 제안·내일 마감 알림(2026-11-29, AI 비용 0)
          await this.step('suggestions', () => this.suggestions.runRules());
          await this.step('due tomorrow', () => this.dueTomorrow());
        }
      } finally {
        await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
      }
    } finally {
      client.release();
      this.running = false;
    }
  }

  private async step(name: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e: any) {
      this.log.error(`${name}: ${e?.message ?? e}`);
    }
  }

  /** 마감이 된 할 일(NTF-1). 한 번 알린 것은 reminded_at으로 표시하고, 마감을 바꾸면 다시 알린다.
   * 표시와 알림을 한 트랜잭션으로 — 알림이 실패하면 표시도 되돌아가 다음에 다시 알린다(코덱스·제미나이 검토). */
  async taskReminders(): Promise<number> {
    const due = await this.db.query<{ id: string }>(
      `select t.id from tasks t where t.deleted_at is null and t.status = 'open' and t.reminded_at is null and t.due_at <= now() and t.due_at > now() - interval '1 day' limit 500`,
    );
    let n = 0;
    for (const { id } of due) {
      await this.db
        .tx(async (q) => {
          const r = await q.one<{
            id: string;
            user_id: string;
            title: string;
            due_at: Date;
            timezone: string;
          }>(
            `update tasks t set reminded_at = now() from users u where t.id = $1 and u.id = t.user_id and t.reminded_at is null and t.deleted_at is null and t.status = 'open' and t.due_at <= now() and t.due_at > now() - interval '1 day' returning t.id, t.user_id, t.title, t.due_at, u.timezone`,
            [id],
          );
          if (!r) return;
          await this.notifications.notify(
            r.user_id,
            {
              source: 'tasks',
              title: `할 일 마감: ${r.title}`,
              body: `마감 ${formatWhen(new Date(r.due_at).toISOString(), r.timezone)}`,
              priority: 'urgent',
              ref: { task_id: r.id },
            },
            q,
          );
          n++;
        })
        .catch((e) => this.log.error(`taskReminder ${id}: ${e?.message ?? e}`));
    }
    return n;
  }

  /** 내일 마감(2026-11-29 '마감 전날 알림', AI 비용 0) — 18~30시간 뒤 마감인 열린 할 일을 한 번씩. 같은 마감이면 다시 알리지 않는다. */
  async dueTomorrow(): Promise<number> {
    const rows = await this.db.query<{ id: string; user_id: string; title: string; due_at: Date; timezone: string; auto_prefs: unknown }>(
      `select t.id, t.user_id, t.title, t.due_at, u.timezone, u.auto_prefs from tasks t join users u on u.id = t.user_id
        where t.deleted_at is null and t.status = 'open' and t.due_at between now() + interval '18 hours' and now() + interval '30 hours' limit 500`,
    );
    let n = 0;
    for (const r of rows) {
      if (!readAutoPrefs(r.auto_prefs).suggest) continue;
      const key = `due1:${r.id}:${new Date(r.due_at).toISOString()}`;
      if (await this.db.one('select 1 as hit from notifications where user_id = $1 and dedupe_key = $2', [r.user_id, key])) continue;
      await this.notifications
        .notify(r.user_id, {
          source: 'tasks',
          title: `내일 마감: ${r.title}`,
          body: `마감 ${formatWhen(new Date(r.due_at).toISOString(), r.timezone)}`,
          priority: 'normal',
          ref: { task_id: r.id },
          dedupe_key: key,
        })
        .then(() => n++)
        .catch((e) => this.log.error(`dueTomorrow ${r.id}: ${e?.message ?? e}`));
    }
    return n;
  }

  /** 곧 시작하는 일정(시작 10분 전). */
  async eventReminders(): Promise<number> {
    const soon = await this.db.query<{ id: string }>(
      `select e.id from events e where e.deleted_at is null and e.reminded_at is null and e.start_at <= now() + make_interval(mins => $1) and e.start_at > now() - interval '5 minutes' limit 500`,
      [REMIND_MINUTES],
    );
    let n = 0;
    for (const { id } of soon) {
      await this.db
        .tx(async (q) => {
          const r = await q.one<{
            id: string;
            user_id: string;
            title: string;
            start_at: Date;
            timezone: string;
          }>(
            `update events e set reminded_at = now() from users u where e.id = $1 and u.id = e.user_id and e.reminded_at is null and e.deleted_at is null and e.start_at <= now() + make_interval(mins => $2) and e.start_at > now() - interval '5 minutes' returning e.id, e.user_id, e.title, e.start_at, u.timezone`,
            [id, REMIND_MINUTES],
          );
          if (!r) return;
          await this.notifications.notify(
            r.user_id,
            {
              source: 'events',
              title: `곧 시작: ${r.title}`,
              body: `시작 ${formatWhen(new Date(r.start_at).toISOString(), r.timezone)}`,
              priority: 'normal',
              ref: { event_id: r.id },
            },
            q,
          );
          n++;
        })
        .catch((e) => this.log.error(`eventReminder ${id}: ${e?.message ?? e}`));
    }
    return n;
  }

  /** 주기가 된 연결된 표를 원본 시트에서 다시 읽는다(GSH-3). 실패·구조 변경은 알림으로 남는다. */
  async sheetSync(): Promise<number> {
    const due = await this.connectors.dueTables();
    for (const t of due) await this.connectors.syncTable(t.user_id, t.id);
    return due.length;
  }

  /** 휴지통 30일 정리(5장), 지난 세션·주인 없는 업로드 정리. */
  async cleanup(): Promise<void> {
    for (const table of ['data_rows', 'blocks', 'tasks', 'events', 'data_tables']) {
      await this.db.query(`delete from ${table} where deleted_at is not null and deleted_at < now() - make_interval(days => $1)`, [TRASH_DAYS]);
    }
    await this.db.query(`delete from sessions where expires_at < now() - interval '7 days' or revoked_at < now() - interval '7 days'`);
    await this.db.query(`delete from ai_commands where status in ('proposed', 'cancelled') and created_at < now() - interval '7 days'`);
    // 미리보기만 하고 표로 만들지 않은 업로드는 하루 뒤에 지운다.
    const stale = await this.db.query<{ id: string; storage_path: string }>(
      `delete from uploads where table_id is null and kind not in ('doc_file', 'ref_file') and created_at < now() - interval '1 day' returning id, storage_path`,
    );
    for (const u of stale) if (u.storage_path) await unlink(u.storage_path).catch(() => undefined);
    // 공문함: 끝낸 지 DOC_KEEP_DAYS 가 지난 공문의 원본 파일은 지운다(목록·요약·뽑은 글은 남김 — 세 모델 합의 B)
    const oldDocs = await this.db.query<{ id: string; storage_path: string }>(
      `delete from uploads u using official_doc_files f, official_docs d
        where u.kind = 'doc_file' and f.upload_id = u.id and d.id = f.doc_id and d.status = 'done' and d.done_at < now() - make_interval(days => $1)
        returning u.id, u.storage_path`,
      [DOC_KEEP_DAYS],
    );
    for (const u of oldDocs) if (u.storage_path) await unlink(u.storage_path).catch(() => undefined);
    // 휴지통에서 비울 공문은 원본 파일부터 지운다(코덱스 검토 — 디스크에 남지 않게)
    const trashed = await this.db.query<{ id: string; storage_path: string }>(
      `delete from uploads u using official_doc_files f, official_docs d
        where u.kind = 'doc_file' and f.upload_id = u.id and d.id = f.doc_id and d.deleted_at is not null and d.deleted_at < now() - make_interval(days => $1)
        returning u.id, u.storage_path`,
      [TRASH_DAYS],
    );
    for (const u of trashed) if (u.storage_path) await unlink(u.storage_path).catch(() => undefined);
    await this.db.query(`delete from official_docs where deleted_at is not null and deleted_at < now() - make_interval(days => $1)`, [TRASH_DAYS]);
  }
}
