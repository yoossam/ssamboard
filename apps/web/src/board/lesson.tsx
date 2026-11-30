/*
 * 수업자료(2026-11-29 — 틀 방식·자유 HTML 둘 다). 블록은 미리 보기, 큰 창은 교사용·학생용·교실 진행·학생 링크·인쇄, 보관함은 단원·차시별.
 * 화면은 서버가 내보내는 격리 문서(/api/lessons/:id/frame)를 틀로 띄운다 — 자유 HTML 은 다른 출처·네트워크 막힘(lessons.controller.ts).
 * 드라이브판은 서버가 없어 틀 방식만 화면 안에서 그리고(스크립트 없음), 자유 HTML 은 서버판에서 돌린다.
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { a2zFontCss, LESSON_SECTION_COLOR, LESSON_SECTION_LABEL, qrMatrix, qrSvgPath, renderLessonHtml, type BlockDto, type LessonDto, type LessonSpec } from '@jarvis/shared';
import { Icon } from '../components/Icon';
import { QrCode } from '../components/QrCode';
import { Button, ClassSheet, Empty, Notice, Sheet, Tag } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { LOCAL_TRACK } from '../lib/edition';
import { queryClient, refresh, useBoard } from '../lib/data';
import { useApp } from '../lib/store';

const KEY = ['lessons'] as const;
export const useLessons = () => useQuery({ queryKey: KEY, queryFn: () => api.get<LessonDto[]>('/lessons') });
const reload = () => queryClient.invalidateQueries({ queryKey: KEY });

/** 수업자료 화면 틀 — 서버판은 격리 문서 주소, 드라이브판은 틀 방식만 그 자리에서 그린다 */
function LessonFrame({ lesson, view, className }: { lesson: LessonDto; view: 'teacher' | 'student'; className?: string }) {
  const free = lesson.mode === 'free';
  if (LOCAL_TRACK) {
    if (free || !lesson.spec) return <Notice tone="info">움직이는 수업자료(자유 HTML)는 서버판에서 돌아갑니다.</Notice>;
    return (
      <iframe
        title={lesson.title}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={renderLessonHtml(lesson.spec, view, '', a2zFontCss(new URL('fonts/', document.baseURI).href))}
        className={className}
      />
    );
  }
  return (
    <iframe
      key={`${lesson.id}:${view}:${lesson.updated_at}`}
      title={lesson.title}
      src={`/api/lessons/${lesson.id}/frame?view=${view}&v=${encodeURIComponent(lesson.updated_at)}`}
      // 자유 HTML 은 겉 문서(스크립트 없음, CSP frame-src 'self' 로 안쪽이 바깥 주소로 못 감) 안의 sandbox 틀에서 돈다.
      // 겉 문서가 안쪽 틀에 스크립트를 허락하려면 겉 틀에는 sandbox 를 걸지 않는다(겉 문서는 CSP 로 스크립트 금지)
      sandbox={free ? undefined : 'allow-popups allow-popups-to-escape-sandbox allow-same-origin'}
      referrerPolicy="no-referrer"
      className={className}
    />
  );
}

/**
 * 보드 위 수업자료는 링크 카드(2026-11-30 선생님 "html 링크를 누르면 새 페이지에서 수업 — 덜 지저분하게").
 * [수업 열기]는 교사용 페이지(QR 포함)를 새 탭으로, [크게]는 쌤보드 안 큰 창(교실 진행·학생용 보기).
 */
export function LessonBody({ block }: { block: BlockDto }) {
  const open = useApp((s) => s.open);
  const toast = useApp((s) => s.toast);
  const [stepping, setStepping] = useState(false);
  const id = typeof block.config.lesson_id === 'string' ? block.config.lesson_id : '';
  const { data, isLoading } = useLessons();
  const lesson = data?.find((l) => l.id === id);
  if (isLoading) return <Empty>불러오는 중</Empty>;
  if (!lesson) return <Empty>수업자료가 없어졌어요(보관함에서 확인)</Empty>;
  const secs = lesson.spec?.sections ?? [];
  const has = [
    secs.length ? `구성 ${secs.length}개` : lesson.mode === 'free' ? '움직이는 활동' : '',
    secs.some((s) => s.video) ? `영상 ${secs.filter((s) => s.video).length}개` : '',
    secs.some((s) => s.quiz_url) ? '퀴즈' : '',
    lesson.spec?.minutes ? `${lesson.spec.minutes}분` : '',
  ].filter(Boolean);
  const teacherUrl = LOCAL_TRACK ? null : `/api/lessons/${lesson.id}/frame?view=teacher`;
  const stepSpec = lesson.mode === 'template' && lesson.spec?.sections.length ? lesson.spec : null;
  const rawStep = sessionStorage.getItem(`ssamboard.lessonStep.${lesson.id}`);
  const savedStep = rawStep === null ? NaN : Number(rawStep); // 저장된 적 없으면(null) 0 으로 읽히지 않게
  const resumeAt = stepSpec && Number.isInteger(savedStep) && savedStep >= 0 && savedStep < stepSpec.sections.length ? savedStep : null;
  return (
    <div className="flex h-full flex-col justify-between gap-2 p-3" data-lesson-block>
      {/* 보드 격자는 transform 을 써서 고정 위치가 블록 안에 갇힌다 — 교실 화면은 문서 맨 위(포털)에 */}
      {stepping && stepSpec && createPortal(<Stepper spec={stepSpec} lessonId={lesson.id} onExit={() => setStepping(false)} />, document.body)}
      <div className="min-w-0">
        <p className="truncate text-xs text-sub">
          {[lesson.subject, lesson.grade, lesson.unit, lesson.lesson_no && `${lesson.lesson_no}차시`].filter(Boolean).join(' · ') || '수업자료'} ·{' '}
          {new Date(lesson.created_at).toLocaleDateString('ko-KR', {
            month: 'long',
            day: 'numeric',
          })}
        </p>
        <p className="mt-0.5 line-clamp-2 text-lg leading-snug font-bold">{lesson.title}</p>
        {has.length > 0 && <p className="mt-1 text-xs text-sub">{has.join(' · ')}</p>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {/* 보드에서 바로 교실 화면 — [나가기]·Esc 면 곧장 보드로, 다시 누르면 하던 단계부터(2026-11-30) */}
        {stepSpec && (
          <Button icon="next" tone="primary" onClick={() => setStepping(true)}>
            {resumeAt !== null ? `수업 이어 하기 (${resumeAt + 1}/${stepSpec.sections.length})` : '▶ 수업 시작'}
          </Button>
        )}
        {teacherUrl ? (
          <Button icon="expand" tone={stepSpec ? undefined : 'primary'} onClick={() => window.open(teacherUrl, '_blank', 'noopener')}>
            수업 열기 ↗
          </Button>
        ) : (
          !stepSpec && (
            <Button icon="expand" tone="primary" onClick={() => open({ kind: 'lesson', lessonId: lesson.id })}>
              크게 · 수업하기
            </Button>
          )
        )}
        {lesson.publish_url && (
          <Button
            icon="paste"
            onClick={() =>
              void navigator.clipboard?.writeText(lesson.publish_url!).then(
                () => toast('학생 링크를 복사했어요'),
                () => window.prompt('이 주소를 복사하세요', lesson.publish_url!),
              )
            }
          >
            학생 링크
          </Button>
        )}
        {teacherUrl && (
          <Button icon="modal" onClick={() => open({ kind: 'lesson', lessonId: lesson.id })}>
            크게
          </Button>
        )}
        <Button icon="archive" onClick={() => void toArchive(block, lesson.title, toast)}>
          보관함으로
        </Button>
      </div>
    </div>
  );
}

/**
 * 수업자료 카드만 보드에서 빼기(2026-11-30 선생님 "블록만 가리기가 없어 불편 — 보관함에서 관리, 지금 만든 것만 블록으로").
 * 수업자료는 지우지 않는다 — 보관함의 [보드에 놓기]로 언제든 다시.
 */
async function toArchive(block: BlockDto, title: string, toast: (text: string, tone?: 'ok' | 'error') => void): Promise<void> {
  try {
    await api.del(`/blocks/${block.id}`);
    await refresh('board');
    toast(`"${title.slice(0, 20)}" 카드를 보관함으로 옮겼어요 — 수업 보관함에서 다시 놓을 수 있어요`);
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

/**
 * 교실 진행(틀 방식) — 2026-11-30 다듬기(선생님 "화면을 더 예쁘게"): 위 진행 막대, 왼쪽 번호 타임라인(지난 단계 ✓, 눌러서 바로),
 * 시작 화면은 수업 개요(목표·수업 흐름 시간 막대·단계 목록), 단계 화면은 흰 카드에 큰 글자, 아래 [이전·다음]에 단계 이름.
 */
function Stepper({ spec, onExit, lessonId }: { spec: LessonSpec; onExit: () => void; lessonId?: string }) {
  // -1 = 시작(수업 개요). 하던 단계를 기억해 다시 들어오면 거기서(2026-11-30 선생님 "수업 모드로 보고 돌아가는 과정이 불편")
  const stepKey = lessonId ? `ssamboard.lessonStep.${lessonId}` : '';
  const [i, setI] = useState(() => {
    const raw = stepKey ? sessionStorage.getItem(stepKey) : null;
    const saved = raw === null ? NaN : Number(raw);
    return Number.isInteger(saved) && saved >= -1 && saved < spec.sections.length ? saved : -1;
  });
  useEffect(() => {
    if (stepKey) sessionStorage.setItem(stepKey, String(i));
  }, [i, stepKey]);
  const n = spec.sections.length;
  const s = i >= 0 ? spec.sections[i] : null;
  // 활동 타이머: 단계마다 정한 분을 거꾸로 센다. 저절로 돌지 않고 눌러야 시작·멈춤(2026-11-30 선생님 "시계가 왜 돌아가지")
  const [left, setLeft] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    setLeft(s?.minutes ? s.minutes * 60 : null);
    setRunning(false);
  }, [i]);
  useEffect(() => {
    if (!running || left === null || left <= 0) return;
    const t = setTimeout(() => setLeft((x) => (x === null ? null : x - 1)), 1000);
    return () => clearTimeout(t);
  }, [left, running]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') setI((x) => Math.min(n - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(-1, x - 1));
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [n, onExit]);
  const mmss = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
  const total = spec.minutes || spec.sections.reduce((a, x) => a + (x.minutes ?? 0), 0);
  const meta = [spec.subject, spec.grade, spec.unit, spec.lesson_no && `${spec.lesson_no}차시`].filter(Boolean) as string[];
  const prev = i > 0 ? spec.sections[i - 1].title : i === 0 ? '수업 개요' : null;
  const next = i < n - 1 ? spec.sections[i + 1].title : null;
  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-ground text-ink" data-stepper>
      <div className="flex items-center gap-3 border-b border-rule bg-card/70 px-6 py-3">
        <span className="min-w-0 truncate text-[clamp(1rem,1.4vw,1.4rem)] font-bold">{spec.title}</span>
        {meta.length > 0 && <span className="hidden shrink-0 rounded-full bg-tint px-3 py-0.5 text-sm text-sub lg:inline">{meta.join(' · ')}</span>}
        <span className="flex-1" />
        {left !== null && (
          <button
            type="button"
            onClick={() => (left <= 0 ? (setLeft(s?.minutes ? s.minutes * 60 : null), setRunning(false)) : setRunning((r) => !r))}
            className={`rounded-full px-4 py-1 text-2xl font-bold tabular-nums transition ${left <= 0 ? 'bg-danger text-white' : running ? 'bg-accent text-white' : 'border border-line bg-card'}`}
            title={`활동 타이머(이 단계 ${s?.minutes ?? 0}분) — 눌러서 ${left <= 0 ? '처음으로' : running ? '멈춤' : '시작'}`}
            data-stepper-timer
          >
            ⏱ {left <= 0 ? '끝! 다시' : `${mmss(left)} ${running ? '❚❚' : '▶'}`}
          </button>
        )}
        <Button icon="close" onClick={onExit}>
          나가기
        </Button>
      </div>
      {/* 진행 막대 */}
      <div className="h-1.5 shrink-0 bg-rule" aria-hidden="true">
        <div className="h-full bg-bar transition-all duration-300" style={{ width: `${((i + 1) / n) * 100}%` }} />
      </div>
      <div className="flex min-h-0 flex-1">
        {/* 왼쪽 수업 과정(번호 타임라인) — 눌러서 바로 그 단계로(2026-11-30 선생님 "앞으로만 넘기면 돌아오기 불편") */}
        <nav aria-label="수업 과정" data-stepper-nav className="w-[min(22rem,25vw)] shrink-0 overflow-y-auto border-r border-rule px-3 py-4">
          <p className="px-2 pb-2 text-xs font-bold tracking-wide text-sub">수업 과정{total ? ` · 총 ${total}분` : ''}</p>
          <ol className="relative">
            <span className="absolute top-5 bottom-5 left-[1.6rem] w-0.5 bg-line" aria-hidden="true" />
            {[
              { n: -1, title: '수업 개요', sub: '오늘의 목표·흐름', color: '' },
              ...spec.sections.map((x, k) => ({ n: k, title: x.title, sub: `${LESSON_SECTION_LABEL[x.kind]}${x.minutes ? ` · ${x.minutes}분` : ''}`, color: LESSON_SECTION_COLOR[x.kind] })),
            ].map((it) => {
              const on = it.n === i;
              const done = it.n < i;
              return (
                <li key={it.n} className="relative">
                  <button
                    type="button"
                    aria-current={on ? 'step' : undefined}
                    onClick={() => setI(it.n)}
                    className={`mb-1 flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition ${on ? 'bg-accent text-white shadow-md' : 'hover:bg-tint'}`}
                  >
                    <span
                      className={`relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold tabular-nums ${on ? 'border-white bg-white text-accent' : done ? 'border-bar bg-bar text-white' : 'border-line bg-card text-sub'}`}
                      style={!on && !done && it.color ? { borderColor: it.color, color: it.color } : undefined}
                    >
                      {it.n < 0 ? '★' : done ? '✓' : it.n + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-[clamp(0.9rem,1.15vw,1.2rem)] leading-snug font-medium">{it.title}</span>
                      <span className={`block text-[clamp(0.72rem,0.85vw,0.9rem)] ${on ? 'text-white/75' : 'text-sub'}`}>{it.sub}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-[3.5vw] py-[3vh]">
          {s === null ? (
            <div className="mx-auto max-w-6xl space-y-[2.5vh]">
              <div className="rounded-3xl bg-accent px-[3vw] py-[3.5vh] text-white shadow-lg">
                {meta.length > 0 && (
                  <p className="text-[clamp(0.9rem,1.4vw,1.5rem)] text-white/75">
                    {meta.join(' · ')}
                    {total ? ` · ${total}분` : ''}
                  </p>
                )}
                <h1 className="mt-1 text-[clamp(2rem,4vw,4.5rem)] leading-tight font-bold">{spec.title}</h1>
              </div>
              {spec.goals.length > 0 && (
                <div className="rounded-3xl border border-line bg-card px-[2.5vw] py-[3vh]">
                  <p className="text-[clamp(1rem,1.6vw,1.8rem)] font-bold text-sub">🎯 오늘의 목표</p>
                  <ul className="mt-2 space-y-1">
                    {spec.goals.map((g) => (
                      <li key={g} className="flex gap-3 text-[clamp(1.2rem,2.3vw,2.6rem)] leading-snug font-medium">
                        <span className="mt-[0.55em] size-2.5 shrink-0 rounded-full bg-bar" aria-hidden="true" />
                        {g}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="rounded-3xl border border-line bg-card px-[2.5vw] py-[3vh]" data-stepper-flow>
                <p className="text-[clamp(1rem,1.6vw,1.8rem)] font-bold text-sub">수업 흐름{total ? ` · ${total}분` : ''}</p>
                {total > 0 && (
                  <div className="mt-3 flex h-4 overflow-hidden rounded-full bg-rule" aria-hidden="true">
                    {spec.sections.map((x, k) =>
                      x.minutes ? (
                        <span
                          key={k}
                          title={`${x.title} ${x.minutes}분`}
                          style={{ flexGrow: x.minutes, background: LESSON_SECTION_COLOR[x.kind] }}
                          className="border-r-2 border-card last:border-r-0"
                        />
                      ) : null,
                    )}
                  </div>
                )}
                <ol className="mt-4 grid gap-2 sm:grid-cols-2">
                  {spec.sections.map((x, k) => (
                    <li key={k}>
                      <button
                        type="button"
                        onClick={() => setI(k)}
                        className="flex w-full items-center gap-3 rounded-2xl border border-rule px-3 py-2.5 text-left transition hover:border-bar hover:bg-tint"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: LESSON_SECTION_COLOR[x.kind] }}>
                          {k + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[clamp(0.95rem,1.25vw,1.35rem)]">{x.title}</span>
                        <span className="shrink-0 text-sm text-sub">
                          {LESSON_SECTION_LABEL[x.kind]}
                          {x.minutes ? ` · ${x.minutes}분` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          ) : (
            <div className="mx-auto flex min-h-full max-w-6xl flex-col">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full px-3 py-1 text-[clamp(0.85rem,1.2vw,1.3rem)] font-bold text-white" style={{ background: LESSON_SECTION_COLOR[s.kind] }}>
                  {i + 1} / {n} · {LESSON_SECTION_LABEL[s.kind]}
                </span>
                {s.minutes ? <span className="rounded-full bg-tint px-3 py-1 text-[clamp(0.85rem,1.2vw,1.3rem)] text-sub">{s.minutes}분</span> : null}
              </div>
              <h2 className="mt-3 text-[clamp(1.8rem,3.6vw,4.2rem)] leading-tight font-bold">{s.title}</h2>
              <div className="mt-[3vh] flex-1 rounded-3xl border border-line bg-card px-[2.5vw] py-[3vh] shadow-sm">
                {s.body && <p className="text-[clamp(1.2rem,2.3vw,2.6rem)] leading-relaxed whitespace-pre-wrap">{s.body}</p>}
                {s.kind === 'video' && !s.video && (
                  <div className="mt-[2vh] rounded-2xl border-2 border-dashed border-line p-[2vw] text-[clamp(1rem,1.6vw,1.8rem)] text-sub" data-video-hole>
                    🎬 영상 자리예요 — 수업자료 창의 <b className="text-ink">[영상 넣기]</b>에 유튜브 주소와 구간을 넣으면 여기에 나와요.
                    {s.links?.[0] && (
                      <a className="ml-2 text-accent underline" href={s.links[0].url} target="_blank" rel="noopener noreferrer">
                        유튜브에서 찾기 ↗
                      </a>
                    )}
                  </div>
                )}
                {s.video && (
                  <div className="mx-auto mt-[2vh] aspect-video max-h-[58vh] overflow-hidden rounded-2xl bg-black">
                    <iframe
                      className="size-full border-0"
                      src={`https://www.youtube-nocookie.com/embed/${s.video.id}?${[s.video.start ? `start=${s.video.start}` : '', s.video.end ? `end=${s.video.end}` : '', 'rel=0'].filter(Boolean).join('&')}`}
                      title={s.title}
                      referrerPolicy="strict-origin-when-cross-origin"
                      allow="encrypted-media; picture-in-picture; fullscreen"
                      allowFullScreen
                    />
                  </div>
                )}
                {(s.steps ?? s.questions?.map((q) => q.q))?.length ? (
                  <ol className="mt-[2.5vh] space-y-[1.6vh]">
                    {(s.steps ?? s.questions!.map((q) => q.q)).map((x, k) => (
                      <li key={k} className="flex gap-[1.2vw] text-[clamp(1.15rem,2.2vw,2.5rem)] leading-snug">
                        <span
                          className="mt-[0.1em] flex size-[1.6em] shrink-0 items-center justify-center rounded-full text-[0.75em] font-bold text-white"
                          style={{ background: LESSON_SECTION_COLOR[s.kind] }}
                        >
                          {k + 1}
                        </span>
                        <span className="min-w-0 flex-1">{x}</span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {s.quiz_url && <QuizQr url={s.quiz_url.startsWith('/') ? `${location.origin}${s.quiz_url}` : s.quiz_url} />}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-rule bg-card/70 px-6 py-3">
        <button
          type="button"
          disabled={prev === null}
          onClick={() => setI((x) => Math.max(-1, x - 1))}
          className="flex max-w-[38%] min-w-0 items-center gap-2 rounded-full border border-line bg-card px-4 py-2 text-[clamp(0.9rem,1.1vw,1.15rem)] transition enabled:hover:border-bar disabled:opacity-40"
        >
          <Icon name="prev" size={18} />
          <span className="truncate">{prev ?? '이전'}</span>
        </button>
        <span className="flex-1 text-center text-sm text-sub tabular-nums">{i < 0 ? '수업 개요' : `${i + 1} / ${n}`}</span>
        <button
          type="button"
          disabled={next === null}
          onClick={() => setI((x) => Math.min(n - 1, x + 1))}
          className="flex max-w-[45%] min-w-0 items-center gap-2 rounded-full bg-accent px-5 py-2 text-[clamp(0.9rem,1.1vw,1.15rem)] font-medium text-white shadow transition hover:opacity-90 disabled:opacity-40"
        >
          <span className="truncate">{next ? `다음: ${next}` : '마지막 단계'}</span>
          <Icon name="next" size={18} />
        </button>
      </div>
    </div>
  );
}

/** 퀴즈 QR — 누르면 화면 가득 크게(2026-11-30 선생님) */
function QuizQr({ url }: { url: string }) {
  return (
    <div className="mt-[3vh] flex flex-wrap items-center gap-[3vw]" data-quiz-qr>
      <QrCode text={url} size="26vh" label="퀴즈 QR 코드" />
      <div className="min-w-0 flex-1">
        <p className="text-[clamp(1.1rem,2vw,2.2rem)] font-bold">휴대폰으로 QR 을 찍어 들어와요</p>
        <p className="mt-1 text-[clamp(0.9rem,1.4vw,1.5rem)] break-all text-sub">{url}</p>
        <p className="mt-2 text-sm text-sub">QR 을 누르면 화면 가득 커져요</p>
      </div>
    </div>
  );
}

export function LessonPanel({ lessonId }: { lessonId: string }) {
  const close = useApp((s) => s.close);
  const toast = useApp((s) => s.toast);
  const openAi = useApp((s) => s.openAi);
  const { data } = useLessons();
  const lesson = data?.find((l) => l.id === lessonId);
  const [view, setView] = useState<'teacher' | 'student'>('teacher');
  const [stepping, setStepping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addVideo, setAddVideo] = useState(false);
  if (!lesson)
    return (
      <Sheet title="수업자료" icon="image" onClose={close}>
        <Empty>수업자료가 없어요</Empty>
      </Sheet>
    );
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      toast(msg);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const tv = () => {
    if (lesson.mode === 'template' && lesson.spec) return setStepping(true);
    // 움직이는 활동은 틀 문서를 새 창 전체 화면으로
    window.open(`/api/lessons/${lesson.id}/frame?view=student`, '_blank', 'noopener');
  };
  const qr = lesson.publish_url ? qrMatrix(lesson.publish_url) : null;
  return (
    <>
      {stepping && lesson.spec && <Stepper spec={lesson.spec} lessonId={lesson.id} onExit={() => setStepping(false)} />}
      <ClassSheet title={lesson.title} icon="image" onClose={close} width={1100} huge flush>
        <div className="flex h-full flex-col" data-lesson-panel>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-rule px-3 py-2">
            <div role="tablist" className="flex rounded-full bg-ground p-0.5 text-sm">
              {(['teacher', 'student'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-full px-3 py-1 ${view === v ? 'bg-card font-bold shadow-sm' : 'text-sub'}`}
                >
                  {v === 'teacher' ? '교사용' : '학생용'}
                </button>
              ))}
            </div>
            <span className="flex-1" />
            <Button icon="expand" tone="primary" onClick={tv}>
              교실 화면으로
            </Button>
            {lesson.mode === 'template' && !LOCAL_TRACK && (
              <Button icon="download" onClick={() => window.open(`/api/lessons/${lesson.id}/frame?view=${view}`, '_blank', 'noopener')}>
                인쇄용 열기
              </Button>
            )}
            {!LOCAL_TRACK && (
              // HTML 한 파일로(글꼴까지 넣어 인터넷 없이도 열림 — 2026-11-30 "HTML 로 결과를 빼 주고")
              <Button icon="save" onClick={() => (location.href = `/api/lessons/${lesson.id}/frame?download=1`)}>
                HTML 파일로 받기
              </Button>
            )}
            {lesson.mode === 'template' && lesson.spec && (
              <Button icon="image" onClick={() => setAddVideo((x) => !x)}>
                영상 넣기
              </Button>
            )}
            <Button
              icon="edit"
              onClick={() => {
                close();
                openAi(`수업자료 "${lesson.title}"(id: ${lesson.id}) 고쳐 줘 — `);
              }}
            >
              AI 로 고치기
            </Button>
          </div>
          {addVideo && lesson.spec && <VideoForm lesson={lesson} onDone={() => setAddVideo(false)} />}
          <div className="flex min-h-0 flex-1">
            <LessonFrame lesson={lesson} view={view} className="min-h-0 flex-1 border-0 bg-white" />
            {!LOCAL_TRACK && (
              <aside className="w-64 shrink-0 space-y-2 overflow-y-auto border-l border-rule p-3 text-sm">
                <p className="font-bold">학생 링크</p>
                {lesson.publish_url ? (
                  <>
                    {qr && (
                      <svg viewBox={`-2 -2 ${qrSvgPath(qr).size + 4} ${qrSvgPath(qr).size + 4}`} className="w-full rounded-lg bg-white" role="img" aria-label="학생 링크 QR">
                        <path d={qrSvgPath(qr).d} fill="#111" />
                      </svg>
                    )}
                    <a href={lesson.publish_url} target="_blank" rel="noopener noreferrer" className="block text-xs break-all text-accent underline" data-lesson-link>
                      {lesson.publish_url}
                    </a>
                    <Button
                      icon="paste"
                      className="w-full"
                      onClick={() =>
                        void navigator.clipboard?.writeText(lesson.publish_url!).then(
                          () => useApp.getState().toast('링크를 복사했어요'),
                          () => window.prompt('이 주소를 복사하세요', lesson.publish_url!),
                        )
                      }
                    >
                      링크 복사
                    </Button>
                    {lesson.publish_expires && (
                      <p className="text-xs text-sub">
                        {new Date(lesson.publish_expires).toLocaleDateString('ko-KR')}
                        까지
                      </p>
                    )}
                    {lesson.changed && <Notice tone="info">고친 내용이 링크에 아직 안 보여요 — [다시 게시]</Notice>}
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        icon="send"
                        tone={lesson.changed ? 'primary' : undefined}
                        disabled={busy}
                        onClick={() => void run(() => api.post(`/lessons/${lesson.id}/publish`, {}), '다시 게시했어요')}
                      >
                        다시 게시
                      </Button>
                      <Button icon="close" disabled={busy} onClick={() => void run(() => api.post(`/lessons/${lesson.id}/unpublish`, {}), '학생 링크를 껐어요')}>
                        링크 끄기
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs leading-relaxed text-sub">학생이 QR 로 여는 페이지예요. 정답·교사 메모는 빠지고, 30일 뒤 닫혀요.</p>
                    <Button icon="send" tone="primary" disabled={busy} onClick={() => void run(() => api.post(`/lessons/${lesson.id}/publish`, {}), '학생 링크를 열었어요')}>
                      학생 링크 열기
                    </Button>
                  </>
                )}
              </aside>
            )}
          </div>
        </div>
      </ClassSheet>
    </>
  );
}

/**
 * 영상 넣기(2026-11-30 선생님 "영상이 빠졌다 — 페이지 안에"): AI 없이 유튜브 주소·구간·자리. 쌤보드가 넣을 수 있는 영상인지 확인하고 학생 링크에도 바로.
 * 영상 자리(영상 없는 영상 구성 — AI 가 주소 없이 만들 때 남김)가 있으면 그 자리를 먼저 고른다.
 */
function VideoForm({ lesson, onDone }: { lesson: LessonDto; onDone: () => void }) {
  const toast = useApp((s) => s.toast);
  const secs = lesson.spec?.sections ?? [];
  const holeAt = secs.findIndex((x) => x.kind === 'video' && !x.video);
  const [url, setUrl] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [at, setAt] = useState<number>(holeAt >= 0 ? holeAt : Math.min(0, secs.length - 1));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/lessons/${lesson.id}/video`, {
        url: url.trim(),
        start: start.trim() || undefined,
        end: end.trim() || undefined,
        at,
      });
      await reload();
      toast('영상을 넣었어요 — 학생 링크에도 바로 보여요');
      onDone();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const inp = 'h-9 rounded-lg border bg-card px-2 text-sm';
  return (
    <div className="flex shrink-0 flex-wrap items-end gap-2 border-b border-rule bg-ground px-3 py-2 text-sm" data-video-form>
      <label className="flex min-w-60 flex-1 flex-col gap-0.5">
        <span className="text-xs text-sub">유튜브 주소</span>
        <input className={inp} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://youtu.be/…" autoFocus />
      </label>
      <label className="flex w-24 flex-col gap-0.5">
        <span className="text-xs text-sub">시작</span>
        <input className={inp} value={start} onChange={(e) => setStart(e.target.value)} placeholder="1:00" />
      </label>
      <label className="flex w-24 flex-col gap-0.5">
        <span className="text-xs text-sub">끝</span>
        <input className={inp} value={end} onChange={(e) => setEnd(e.target.value)} placeholder="2:30" />
      </label>
      <label className="flex min-w-44 flex-col gap-0.5">
        <span className="text-xs text-sub">넣을 자리</span>
        <select className={inp} value={at} onChange={(e) => setAt(Number(e.target.value))}>
          <option value={-1}>맨 앞</option>
          {secs.map((x, i) => (
            <option key={i} value={i}>
              {x.kind === 'video' && !x.video ? `🎬 영상 자리: ${x.title}` : `「${x.title}」 뒤`}
            </option>
          ))}
        </select>
      </label>
      <Button icon="check" tone="primary" disabled={busy || !url.trim()} onClick={() => void save()}>
        넣기
      </Button>
      <a
        className="pb-2 text-xs text-accent underline"
        href={`https://www.youtube.com/results?search_query=${encodeURIComponent([lesson.subject, lesson.title].filter(Boolean).join(' '))}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        유튜브에서 찾기 ↗
      </a>
    </div>
  );
}

/** 날짜 이름: 오늘·어제·11월 28일(토) */
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000);
  if (diff === 0) return '오늘';
  if (diff === 1) return '어제';
  return d.toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  });
}

/** 수업 보관함 — 만든 날짜별로 차곡차곡(2026-11-30 선생님), 열기·링크·복제·지우기 */
export function LessonsPanel() {
  const close = useApp((s) => s.close);
  const replace = useApp((s) => s.replace);
  const toast = useApp((s) => s.toast);
  const openAi = useApp((s) => s.openAi);
  const { data = [], isLoading } = useLessons();
  // 지금 보드에 카드가 있는 수업자료 → 그 블록(보드에서 빼기·놓기를 줄마다 — 2026-11-30)
  const { data: board } = useBoard();
  const onBoard = new Map<string, BlockDto>();
  for (const b of board?.blocks ?? []) if (b.type === 'lesson' && typeof b.config.lesson_id === 'string') onBoard.set(b.config.lesson_id, b);
  const groups = new Map<string, LessonDto[]>();
  for (const l of data) {
    const k = dayLabel(l.created_at);
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      await reload();
      toast(msg);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <Sheet title="수업 보관함" icon="archive" onClose={close} width={760} tall>
      <div className="space-y-4 p-4" data-lessons>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-sub">AI 로 만든 수업자료가 만든 날짜별로 쌓여요. 자료마다 학생 링크(HTML 페이지)가 있고, 지난 자료를 복제해 다음 차시로 고쳐 쓰세요.</p>
          <Button
            icon="sparkle"
            tone="primary"
            onClick={() => {
              close();
              openAi('수업자료 만들어 줘 — 과목·학년·주제: ');
            }}
          >
            새로 만들기
          </Button>
        </div>
        {isLoading ? (
          <Empty>불러오는 중</Empty>
        ) : data.length === 0 ? (
          <Empty>아직 수업자료가 없어요. AI 에게 "○학년 ○○ 수업자료 만들어 줘"라고 해 보세요.</Empty>
        ) : (
          [...groups].map(([k, list]) => (
            <section key={k}>
              <h3 className="mb-1.5 text-sm font-bold text-accent">{k}</h3>
              <ul className="space-y-1">
                {list.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 rounded-lg bg-ground px-2.5 py-1.5 text-sm">
                    <Icon name={l.mode === 'free' ? 'sparkle' : 'image'} size={14} className="shrink-0 text-accent" />
                    <button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => replace({ kind: 'lesson', lessonId: l.id })}>
                      {l.lesson_no ? `${l.lesson_no}차시 · ` : ''}
                      {l.title}
                    </button>
                    {[l.subject, l.grade, l.unit].some(Boolean) && <span className="hidden shrink-0 text-xs text-sub sm:inline">{[l.subject, l.grade, l.unit].filter(Boolean).join(' · ')}</span>}
                    {l.publish_url && (
                      <a href={l.publish_url} target="_blank" rel="noopener noreferrer" className="shrink-0" title="학생 링크(HTML 페이지) 열기">
                        <Tag tone="accent">링크</Tag>
                      </a>
                    )}
                    {onBoard.has(l.id) ? (
                      <>
                        <Tag tone="accent">보드에 있음</Tag>
                        <button
                          type="button"
                          className="shrink-0 text-xs text-sub hover:text-accent"
                          title="보드에서 이 카드만 빼요(수업자료는 그대로)"
                          data-lesson-unplace
                          onClick={() => void act(() => api.del(`/blocks/${onBoard.get(l.id)!.id}`).then(() => refresh('board')), '보드에서 뺐어요')}
                        >
                          보드에서 빼기
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="shrink-0 text-xs text-sub hover:text-accent"
                        title="지금 보드에 이 수업자료 카드를 다시 놓아요"
                        data-lesson-place
                        onClick={() =>
                          void act(
                            () =>
                              api
                                .post('/blocks', {
                                  type: 'lesson',
                                  title: l.title.slice(0, 60),
                                  config: { lesson_id: l.id },
                                })
                                .then(() => refresh('board')),
                            '보드에 놓았어요',
                          )
                        }
                      >
                        보드에 놓기
                      </button>
                    )}
                    <button type="button" className="shrink-0 text-xs text-sub hover:text-accent" onClick={() => void act(() => api.post(`/lessons/${l.id}/duplicate`, {}), '복제했어요')}>
                      복제
                    </button>
                    <button type="button" className="shrink-0 text-xs text-sub hover:text-danger" onClick={() => void act(() => api.del(`/lessons/${l.id}`), '지웠어요')}>
                      지우기
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </Sheet>
  );
}

/** 승인·바로 처리로 방금 만든 수업자료를 크게 연다 — 링크·QR 이 바로 보이게(2026-11-30 "만들면 링크를 주도록") */
export function openCreatedLesson(touched: { entity: string; id: string }[] | undefined): boolean {
  const id = touched?.find((t) => t.entity === 'lessons')?.id;
  if (!id) return false;
  const app = useApp.getState();
  app.closeAi();
  void reload().then(() => app.open({ kind: 'lesson', lessonId: id }));
  return true;
}
