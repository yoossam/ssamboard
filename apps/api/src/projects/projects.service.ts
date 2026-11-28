import { Injectable } from '@nestjs/common';
import { checkProjectFields, PROJECT_LOG_MAX, type ProjectDto, type ProjectField } from '@jarvis/shared';
import { bad, notFound } from '../common/http';
import { Db, type Queryable } from '../db/db.service';

/** 사업 카드(2026-11-29 학교 업무 흐름 ②). 사용자 것만 읽고 쓴다. */
@Injectable()
export class ProjectsService {
  constructor(private readonly db: Db) {}

  async list(userId: string, q: Queryable = this.db, withDone = true): Promise<ProjectDto[]> {
    const rows = await q.query<{ id: string; name: string; summary: string; fields: ProjectField[]; status: 'active' | 'done'; updated_at: Date }>(
      `select id, name, summary, fields, status, updated_at from projects where user_id = $1 and deleted_at is null ${withDone ? '' : "and status = 'active'"} order by status, updated_at desc`,
      [userId],
    );
    if (rows.length === 0) return [];
    const logs = await q.query<{ id: string; project_id: string; on_date: string; text: string; created_at: Date }>(
      "select id, project_id, to_char(on_date, 'YYYY-MM-DD') as on_date, text, created_at from project_logs where user_id = $1 and deleted_at is null and project_id = any($2::uuid[]) order by on_date, created_at",
      [userId, rows.map((r) => r.id)],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      summary: r.summary,
      fields: Array.isArray(r.fields) ? r.fields : [],
      status: r.status,
      updated_at: new Date(r.updated_at).toISOString(),
      logs: logs.filter((l) => l.project_id === r.id).map((l) => ({ id: l.id, on: l.on_date, text: l.text, created_at: new Date(l.created_at).toISOString() })),
    }));
  }

  async get(userId: string, id: string, q: Queryable = this.db): Promise<ProjectDto | null> {
    return (await this.list(userId, q)).find((p) => p.id === id) ?? null;
  }

  async create(userId: string, input: { name: string; summary?: string; fields?: unknown }, q: Queryable = this.db, commandId: string | null = null): Promise<{ id: string }> {
    const name = String(input.name ?? '')
      .trim()
      .slice(0, 100);
    if (!name) bad('사업 이름이 필요합니다.');
    const f = checkProjectFields(input.fields);
    if (!f.ok) bad(f.error);
    const row = await q.one<{ id: string }>('insert into projects(user_id, name, summary, fields, command_id) values ($1, $2, $3, $4::jsonb, $5) returning id', [
      userId,
      name,
      String(input.summary ?? '').slice(0, 4000),
      JSON.stringify((f as { fields: ProjectField[] }).fields),
      commandId,
    ]);
    return row!;
  }

  async update(userId: string, id: string, input: { name?: string; summary?: string; fields?: unknown; status?: string }, q: Queryable = this.db): Promise<void> {
    const f = input.fields === undefined ? null : checkProjectFields(input.fields);
    if (f && !f.ok) bad(f.error);
    const status = input.status === 'done' || input.status === 'active' ? input.status : null;
    const r = await q.query(
      'update projects set name = coalesce($3, name), summary = coalesce($4, summary), fields = coalesce($5::jsonb, fields), status = coalesce($6, status), updated_at = now() where id = $1 and user_id = $2 and deleted_at is null returning id',
      [
        id,
        userId,
        input.name === undefined ? null : String(input.name).trim().slice(0, 100) || bad('사업 이름이 비었습니다.'),
        input.summary === undefined ? null : String(input.summary).slice(0, 4000),
        f ? JSON.stringify((f as { fields: ProjectField[] }).fields) : null,
        status,
      ],
    );
    if (r.length === 0) notFound('사업');
  }

  async addLog(userId: string, projectId: string, input: { on?: string; text?: string }, q: Queryable = this.db, commandId: string | null = null): Promise<{ id: string }> {
    const text = String(input.text ?? '')
      .trim()
      .slice(0, PROJECT_LOG_MAX);
    if (!text) bad('기록 내용이 비었습니다.');
    const on = typeof input.on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.on) ? input.on : new Date().toISOString().slice(0, 10);
    if (!(await q.one('select 1 as hit from projects where id = $1 and user_id = $2 and deleted_at is null', [projectId, userId]))) notFound('사업');
    const row = await q.one<{ id: string }>('insert into project_logs(user_id, project_id, on_date, text, command_id) values ($1, $2, $3::date, $4, $5) returning id', [
      userId,
      projectId,
      on,
      text,
      commandId,
    ]);
    await q.query('update projects set updated_at = now() where id = $1 and user_id = $2', [projectId, userId]);
    return row!;
  }

  async removeLog(userId: string, logId: string): Promise<void> {
    const r = await this.db.query('update project_logs set deleted_at = now() where id = $1 and user_id = $2 and deleted_at is null returning id', [logId, userId]);
    if (r.length === 0) notFound('기록');
  }

  async remove(userId: string, id: string): Promise<void> {
    const r = await this.db.query('update projects set deleted_at = now(), updated_at = now() where id = $1 and user_id = $2 and deleted_at is null returning id', [id, userId]);
    if (r.length === 0) notFound('사업');
  }
}
