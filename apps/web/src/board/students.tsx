/*
 * 학생 명단(2026-11-30 선생님 "학생 명단은 교사가 수업 보드에 미리 입력 — 퀴즈에 그 이름으로만 들어오게, 결과는 DB 에, 나중에 평가까지").
 * 한 줄에 한 명(번호는 앞에). 저장하면 같은 이름은 기록이 그대로 이어지고, 빠진 이름은 명단에서만 빠진다(지난 기록은 남음).
 * 학생별로 낸 퀴즈 수·평균이 쌓인다 — 평가의 바탕. 학생 이름은 AI(바깥 모델)로 보내지 않는다.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { parseStudents, STUDENT_MAX, type StudentDto } from '@jarvis/shared';
import { Button, Empty, Sheet } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { queryClient } from '../lib/data';
import { useApp } from '../lib/store';

const KEY = ['students'] as const;
export const useStudents = () => useQuery({ queryKey: KEY, queryFn: () => api.get<StudentDto[]>('/students') });

const toText = (list: StudentDto[]) => list.map((s) => (s.number ? `${s.number} ${s.name}` : s.name)).join('\n');

export function StudentsPanel() {
  const close = useApp((s) => s.close);
  const toast = useApp((s) => s.toast);
  const { data = [], isLoading } = useStudents();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (text === null && !isLoading) setText(toText(data));
  }, [isLoading]);
  const draft = text ?? '';
  const parsed = parseStudents(draft);
  const changed = text !== null && draft.trim() !== toText(data).trim();
  const save = async () => {
    setBusy(true);
    try {
      const out = await api.put<StudentDto[]>('/students', { text: draft });
      queryClient.setQueryData(KEY, out);
      setText(toText(out));
      toast(`학생 ${out.length}명을 저장했어요`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="학생 명단" icon="tasks" onClose={close} width={820} tall>
      <div className="grid gap-4 p-4 md:grid-cols-[1fr_1.2fr]" data-students>
        <div className="flex min-h-0 flex-col gap-2">
          <p className="text-sm leading-relaxed text-sub">
            한 줄에 한 명, 번호는 앞에(예: <b>3 김민수</b>). 퀴즈에 들어올 때 학생은 이 이름과 <b>똑같이</b> 적어야 해요(띄어쓰기만 봐줌). 엑셀에서 복사해 붙여 넣어도 돼요.
          </p>
          <textarea
            className="min-h-72 flex-1 rounded-xl border bg-card p-3 text-base leading-7"
            value={draft}
            onChange={(e) => setText(e.target.value)}
            placeholder={'1 김민수\n2 이서연\n3 박지후'}
            aria-label="학생 명단"
          />
          <div className="flex items-center gap-2">
            <span className="flex-1 text-sm text-sub">
              {parsed.length}명{parsed.length >= STUDENT_MAX ? ` (최대 ${STUDENT_MAX}명)` : ''}
            </span>
            <Button icon="check" tone="primary" disabled={busy || !changed} onClick={() => void save()}>
              저장
            </Button>
          </div>
        </div>
        <div className="min-h-0 overflow-auto">
          <p className="mb-2 text-sm font-bold">학생별 퀴즈 기록</p>
          {isLoading ? (
            <Empty>불러오는 중</Empty>
          ) : data.length === 0 ? (
            <Empty>명단을 넣으면 퀴즈 결과가 학생마다 쌓여요(평가의 바탕).</Empty>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-sub">
                <tr>
                  <th className="py-1">번호</th>
                  <th>이름</th>
                  <th className="text-right">낸 퀴즈</th>
                  <th className="text-right">평균</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {data.map((s) => (
                  <tr key={s.id}>
                    <td className="py-1.5 text-sub tabular-nums">{s.number ?? ''}</td>
                    <td className="font-medium">{s.name}</td>
                    <td className="text-right tabular-nums">{s.quizzes}</td>
                    <td className="text-right tabular-nums">{s.avg_percent === null ? '—' : `${s.avg_percent}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Sheet>
  );
}
