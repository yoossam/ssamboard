import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { checkFreeHtml, checkLessonSpec, type LessonDto, type LessonSpec, youtubeId } from '@jarvis/shared';
import { bad, notFound } from '../common/http';
import { config } from '../config';
import { Db, type Queryable } from '../db/db.service';

/** 수업자료(2026-11-29). 만들기·고치기는 초안에만, 학생 링크는 게시본(불변 스냅샷)만 보인다. */
@Injectable()
export class LessonsService {
  constructor(private readonly db: Db) {}

  private dto(r: any): LessonDto {
    const pub = r.published as { mode: string; spec?: unknown; html?: string } | null;
    const changed = !pub || pub.mode !== r.mode || JSON.stringify(pub.spec ?? null) !== JSON.stringify(r.spec ?? null) || (pub.html ?? null) !== (r.html ?? null);
    const live = r.publish_token && (!r.publish_expires || new Date(r.publish_expires).getTime() > Date.now());
    return {
      id: r.id,
      title: r.title,
      mode: r.mode,
      spec: r.spec ?? null,
      subject: r.subject,
      grade: r.grade,
      unit: r.unit,
      lesson_no: r.lesson_no,
      publish_url: live ? `${config.publicUrl}/l/${r.publish_token}` : null,
      publish_expires: r.publish_expires ? new Date(r.publish_expires).toISOString() : null,
      changed: !!r.publish_token && changed,
      updated_at: new Date(r.updated_at).toISOString(),
      created_at: new Date(r.created_at).toISOString(),
    };
  }

  async list(userId: string, q: Queryable = this.db): Promise<LessonDto[]> {
    const rows = await q.query('select * from lessons where user_id = $1 and deleted_at is null order by created_at desc limit 300', [userId]);
    return rows.map((r) => this.dto(r));
  }

  async get(userId: string, id: string, q: Queryable = this.db): Promise<(LessonDto & { html: string | null }) | null> {
    const r = await q.one<any>('select * from lessons where id = $1 and user_id = $2 and deleted_at is null', [id, userId]);
    return r ? { ...this.dto(r), html: r.html ?? null } : null;
  }

  /** 입력 검사 — 틀 방식은 spec, 자유는 html */
  check(input: { mode?: unknown; spec?: unknown; html?: unknown }): { mode: 'template'; spec: LessonSpec } | { mode: 'free'; html: string } {
    if (input.mode === 'free') {
      const c = checkFreeHtml(input.html);
      if (!c.ok) bad(c.error);
      return { mode: 'free', html: (c as { html: string }).html };
    }
    const c = checkLessonSpec(input.spec);
    if (!c.ok) bad(c.error);
    return { mode: 'template', spec: (c as { spec: LessonSpec }).spec };
  }

  async create(
    userId: string,
    input: { title: string; meta?: { subject?: string; grade?: string; unit?: string; lesson_no?: string }; mode: 'template' | 'free'; spec?: LessonSpec; html?: string },
    q: Queryable = this.db,
    commandId: string | null = null,
  ): Promise<{ id: string }> {
    const m = input.meta ?? {};
    const row = await q.one<{ id: string }>(
      'insert into lessons(user_id, title, mode, spec, html, subject, grade, unit, lesson_no, command_id) values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10) returning id',
      [
        userId,
        input.title.slice(0, 120),
        input.mode,
        input.mode === 'template' ? JSON.stringify(input.spec) : null,
        input.mode === 'free' ? input.html : null,
        String(m.subject ?? '').slice(0, 40),
        String(m.grade ?? '').slice(0, 20),
        String(m.unit ?? '').slice(0, 80),
        String(m.lesson_no ?? '').slice(0, 20),
        commandId,
      ],
    );
    return row!;
  }

  async update(userId: string, id: string, input: { title?: string; mode?: 'template' | 'free'; spec?: LessonSpec; html?: string }, q: Queryable = this.db): Promise<void> {
    const r = await q.query(
      `update lessons set title = coalesce($3, title), mode = coalesce($4, mode),
         spec = case when $4 = 'free' then null when $5::jsonb is not null then $5::jsonb else spec end,
         html = case when $4 = 'template' then null when $6::text is not null then $6 else html end, updated_at = now()
       where id = $1 and user_id = $2 and deleted_at is null returning id`,
      [id, userId, input.title?.slice(0, 120) ?? null, input.mode ?? null, input.spec ? JSON.stringify(input.spec) : null, input.html ?? null],
    );
    if (r.length === 0) notFound('수업자료');
  }

  /** 게시: 지금 초안을 게시본으로(학생 링크, 기본 30일 만료). 열쇠는 처음 한 번 만들고 다시 게시해도 그대로 */
  async publish(userId: string, id: string, days = 30, q: Queryable = this.db): Promise<{ url: string; expires: string }> {
    if (config.shareMode === 'drive') bad('학생 링크는 서버판에서만 됩니다. 드라이브판은 인쇄·교실 화면으로 쓰세요.');
    const token = randomBytes(18).toString('base64url');
    const r = await q.one<{ publish_token: string; publish_expires: Date }>(
      `update lessons set published = jsonb_build_object('mode', mode, 'spec', spec, 'html', html, 'title', title, 'at', now()),
         publish_token = case when publish_token is not null and (publish_expires is null or publish_expires > now()) then publish_token else $3 end, publish_expires = now() + make_interval(days => $4), updated_at = now()
       where id = $1 and user_id = $2 and deleted_at is null returning publish_token, publish_expires`,
      [id, userId, token, Math.min(365, Math.max(1, Math.round(days)))],
    );
    if (!r) notFound('수업자료');
    return { url: `${config.publicUrl}/l/${r!.publish_token}`, expires: new Date(r!.publish_expires).toISOString() };
  }

  /**
   * 영상 넣기(2026-11-30 선생님 "영상이 빠졌다 — 페이지 안에 넣어 줘"): AI 없이 주소·구간으로 바로.
   * at: 그 번호의 영상 자리(영상 없는 video 구성)를 채우거나, 그 번호 뒤에 새 영상 구성을 끼운다(-1 이면 맨 앞). 넣기 막힌 영상은 거절.
   */
  async setVideo(userId: string, id: string, input: { url?: unknown; start?: unknown; end?: unknown; title?: unknown; at?: unknown }, check: (id: string) => Promise<{ kind: string }>): Promise<void> {
    const cur = await this.get(userId, id);
    if (!cur) notFound('수업자료');
    if (cur!.mode !== 'template' || !cur!.spec) bad('움직이는 활동(자유 HTML)에는 영상을 넣을 수 없어요. 틀 방식 수업자료에 넣어 주세요.');
    const vid = youtubeId(input.url);
    if (!vid) bad('유튜브 주소를 알아보지 못했어요(watch·youtu.be·shorts 주소).');
    const c = await check(vid!);
    if (c.kind === 'blocked') bad('이 영상은 주인이 다른 사이트에 넣기를 막아 두어 수업 페이지에서 재생되지 않아요. 다른 영상을 골라 주세요.');
    if (c.kind === 'missing') bad('없는 영상이거나 비공개예요. 주소를 확인해 주세요.');
    const secs = [...cur!.spec!.sections];
    const at = Number.isInteger(input.at) ? Math.max(-1, Math.min(secs.length - 1, input.at as number)) : -2;
    const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : (c as any).title ? String((c as any).title).slice(0, 120) : '영상';
    const section: any = { kind: 'video', title, youtube: vid, start: input.start, end: input.end };
    if (at >= 0 && secs[at]?.kind === 'video' && !secs[at].video) secs[at] = { ...secs[at], ...section, title: secs[at].title || title, links: undefined };
    else secs.splice(at === -2 ? Math.min(1, secs.length) : at + 1, 0, section);
    const checked = checkLessonSpec({ ...cur!.spec, sections: secs });
    if (!checked.ok) bad(checked.error);
    await this.update(userId, id, { spec: (checked as { spec: LessonSpec }).spec });
    await this.republishIfLive(userId, id);
  }

  /** 고친 뒤 학생 링크도 새 내용으로(링크가 살아 있을 때만 — 2026-11-30 "만들면 늘 링크") */
  async republishIfLive(userId: string, id: string, q: Queryable = this.db): Promise<void> {
    const r = await q.one('select 1 from lessons where id = $1 and user_id = $2 and publish_token is not null and (publish_expires is null or publish_expires > now())', [id, userId]);
    if (r) await this.publish(userId, id, 30, q);
  }

  async unpublish(userId: string, id: string): Promise<void> {
    const r = await this.db.query('update lessons set publish_token = null, published = null, publish_expires = null, updated_at = now() where id = $1 and user_id = $2 returning id', [id, userId]);
    if (r.length === 0) notFound('수업자료');
  }

  async duplicate(userId: string, id: string): Promise<{ id: string }> {
    const row = await this.db.one<{ id: string }>(
      `insert into lessons(user_id, title, mode, spec, html, subject, grade, unit, lesson_no)
       select user_id, title || ' (복사)', mode, spec, html, subject, grade, unit, lesson_no from lessons where id = $1 and user_id = $2 and deleted_at is null returning id`,
      [id, userId],
    );
    if (!row) notFound('수업자료');
    return row!;
  }

  async remove(userId: string, id: string): Promise<void> {
    const r = await this.db.query('update lessons set deleted_at = now(), publish_token = null, updated_at = now() where id = $1 and user_id = $2 and deleted_at is null returning id', [id, userId]);
    if (r.length === 0) notFound('수업자료');
  }

  /** 학생 링크로 연 게시본(로그인 없음) — 만료·철회면 null */
  async byToken(token: string): Promise<{ title: string; mode: 'template' | 'free'; spec?: LessonSpec; html?: string } | null> {
    // 만료된 링크는 다시 게시하면 새 열쇠가 된다(옛 주소로 새 게시본을 못 봄 — 코덱스 검토)
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
    const r = await this.db.one<{ published: any }>('select published from lessons where publish_token = $1 and deleted_at is null and (publish_expires is null or publish_expires > now())', [token]);
    return r?.published ?? null;
  }
}
