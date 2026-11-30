import { Injectable } from '@nestjs/common';
import { parseStudents, studentKeys, STUDENT_MAX, type StudentDto } from '@jarvis/shared';
import { bad } from '../common/http';
import { Db } from '../db/db.service';

/**
 * 학생 명단(2026-11-30). 퀴즈 명단 입장의 기준이고, 응답이 학생에 이어져 학생별 기록(평가 바탕)이 된다.
 * 명단을 고쳐 저장하면: 같은 이름은 그 줄을 그대로(기록 유지), 새 이름은 더하고, 빠진 이름은 지운 표시만(지난 기록은 남음).
 * 학생 이름은 AI(바깥 모델)로 보내지 않는다 — 이 서비스를 AI 도구에 잇지 않는다.
 */
@Injectable()
export class StudentsService {
  constructor(private readonly db: Db) {}

  async list(userId: string): Promise<StudentDto[]> {
    const rows = await this.db.query<any>(
      `select s.id, s.name, s.number,
              count(r.id)::int as quizzes,
              round(avg(case when g.n > 0 then r.score * 100.0 / g.n end))::int as avg_percent,
              max(r.created_at) as last_at
         from students s
         left join quiz_responses r on r.student_id = s.id and not r.hidden and not r.removed
         left join quizzes z on z.id = r.quiz_id and z.deleted_at is null
         left join lateral (select count(*)::int as n from jsonb_array_elements(z.spec->'questions') q where q->>'type' <> 'short') g on true
        where s.user_id = $1 and s.deleted_at is null
        group by s.id order by s.number nulls last, s.name`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      number: r.number ?? null,
      quizzes: r.quizzes,
      avg_percent: r.avg_percent ?? null,
      last_at: r.last_at ? new Date(r.last_at).toISOString() : null,
    }));
  }

  /** 명단 글 통째로 저장(한 줄에 한 명, 번호는 앞에) */
  async save(userId: string, text: unknown): Promise<StudentDto[]> {
    if (typeof text !== 'string') bad('명단(text)이 필요합니다.');
    if ((text as string).length > 5000) bad('명단이 너무 깁니다.');
    const list = parseStudents(text as string);
    if (list.length >= STUDENT_MAX && (text as string).split(/\n/).filter((l) => l.trim()).length > STUDENT_MAX) bad(`학생은 ${STUDENT_MAX}명까지 넣을 수 있어요.`);
    await this.db.tx(async (q) => {
      const keys = studentKeys(list);
      await q.query('update students set deleted_at = now(), updated_at = now() where user_id = $1 and deleted_at is null and not (name_key = any($2::text[]))', [userId, keys]);
      for (const [i, s] of list.entries())
        await q.query(
          `insert into students(user_id, name, name_key, number) values ($1, $2, $3, $4)
           on conflict (user_id, name_key) do update set name = excluded.name, number = excluded.number, deleted_at = null, updated_at = now()`,
          [userId, s.name, keys[i], s.number],
        );
    });
    return this.list(userId);
  }
}
