/*
 * 수업자료(2026-11-29 — 틀 방식·자유 HTML 둘 다). 블록은 미리 보기, 큰 창은 교사용·학생용·교실 진행·학생 링크·인쇄, 보관함은 단원·차시별.
 * 화면은 서버가 내보내는 격리 문서(/api/lessons/:id/frame)를 틀로 띄운다 — 자유 HTML 은 다른 출처·네트워크 막힘(lessons.controller.ts).
 * 드라이브판은 서버가 없어 틀 방식만 화면 안에서 그리고(스크립트 없음), 자유 HTML 은 서버판에서 돌린다.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  a2zFontCss,
  LESSON_SECTION_ICON,
  LESSON_SECTION_LABEL,
  qrMatrix,
  qrSvgPath,
  renderLessonHtml,
  type BlockDto,
  type LessonDto,
  type LessonSpec,
} from "@jarvis/shared";
import { Icon } from "../components/Icon";
import {
  Button,
  ClassSheet,
  Empty,
  Notice,
  Sheet,
  Tag,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { LOCAL_TRACK } from "../lib/edition";
import { queryClient, refresh } from "../lib/data";
import { useApp } from "../lib/store";

const KEY = ["lessons"] as const;
export const useLessons = () =>
  useQuery({ queryKey: KEY, queryFn: () => api.get<LessonDto[]>("/lessons") });
const reload = () => queryClient.invalidateQueries({ queryKey: KEY });

/** 수업자료 화면 틀 — 서버판은 격리 문서 주소, 드라이브판은 틀 방식만 그 자리에서 그린다 */
function LessonFrame({
  lesson,
  view,
  className,
}: {
  lesson: LessonDto;
  view: "teacher" | "student";
  className?: string;
}) {
  const free = lesson.mode === "free";
  if (LOCAL_TRACK) {
    if (free || !lesson.spec)
      return (
        <Notice tone="info">
          움직이는 수업자료(자유 HTML)는 서버판에서 돌아갑니다.
        </Notice>
      );
    return (
      <iframe
        title={lesson.title}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        srcDoc={renderLessonHtml(
          lesson.spec,
          view,
          "",
          a2zFontCss(new URL("fonts/", document.baseURI).href),
        )}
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
      sandbox={
        free
          ? undefined
          : "allow-popups allow-popups-to-escape-sandbox allow-same-origin"
      }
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
  const id =
    typeof block.config.lesson_id === "string" ? block.config.lesson_id : "";
  const { data, isLoading } = useLessons();
  const lesson = data?.find((l) => l.id === id);
  if (isLoading) return <Empty>불러오는 중</Empty>;
  if (!lesson) return <Empty>수업자료가 없어졌어요(보관함에서 확인)</Empty>;
  const secs = lesson.spec?.sections ?? [];
  const has = [
    secs.length
      ? `구성 ${secs.length}개`
      : lesson.mode === "free"
        ? "움직이는 활동"
        : "",
    secs.some((s) => s.video)
      ? `영상 ${secs.filter((s) => s.video).length}개`
      : "",
    secs.some((s) => s.quiz_url) ? "퀴즈" : "",
    lesson.spec?.minutes ? `${lesson.spec.minutes}분` : "",
  ].filter(Boolean);
  const teacherUrl = LOCAL_TRACK
    ? null
    : `/api/lessons/${lesson.id}/frame?view=teacher`;
  return (
    <div
      className="flex h-full flex-col justify-between gap-2 p-3"
      data-lesson-block
    >
      <div className="min-w-0">
        <p className="truncate text-xs text-sub">
          {[
            lesson.subject,
            lesson.grade,
            lesson.unit,
            lesson.lesson_no && `${lesson.lesson_no}차시`,
          ]
            .filter(Boolean)
            .join(" · ") || "수업자료"}{" "}
          ·{" "}
          {new Date(lesson.created_at).toLocaleDateString("ko-KR", {
            month: "long",
            day: "numeric",
          })}
        </p>
        <p className="mt-0.5 line-clamp-2 text-lg leading-snug font-bold">
          {lesson.title}
        </p>
        {has.length > 0 && (
          <p className="mt-1 text-xs text-sub">{has.join(" · ")}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {teacherUrl ? (
          <Button
            icon="expand"
            tone="primary"
            onClick={() => window.open(teacherUrl, "_blank", "noopener")}
          >
            수업 열기 ↗
          </Button>
        ) : (
          <Button
            icon="expand"
            tone="primary"
            onClick={() => open({ kind: "lesson", lessonId: lesson.id })}
          >
            크게 · 수업하기
          </Button>
        )}
        {lesson.publish_url && (
          <Button
            icon="paste"
            onClick={() =>
              void navigator.clipboard?.writeText(lesson.publish_url!).then(
                () => toast("학생 링크를 복사했어요"),
                () =>
                  window.prompt("이 주소를 복사하세요", lesson.publish_url!),
              )
            }
          >
            학생 링크
          </Button>
        )}
        {teacherUrl && (
          <Button
            icon="modal"
            onClick={() => open({ kind: "lesson", lessonId: lesson.id })}
          >
            크게
          </Button>
        )}
      </div>
    </div>
  );
}

/** 교실 진행(틀 방식): 한 화면에 구성 하나, 큰 글자, 타이머 */
function Stepper({ spec, onExit }: { spec: LessonSpec; onExit: () => void }) {
  const [i, setI] = useState(-1); // -1 = 표지(목표)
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
    const t = setTimeout(
      () => setLeft((x) => (x === null ? null : x - 1)),
      1000,
    );
    return () => clearTimeout(t);
  }, [left, running]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ")
        setI((x) => Math.min(spec.sections.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(-1, x - 1));
      if (e.key === "Escape") onExit();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [spec.sections.length, onExit]);
  const mmss = (n: number) =>
    `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-ground text-ink"
      data-stepper
    >
      <div className="flex items-center gap-3 px-6 py-3">
        <span className="text-lg font-bold">{spec.title}</span>
        <span className="flex-1" />
        {left !== null && (
          <button
            type="button"
            onClick={() =>
              left <= 0
                ? (setLeft(s?.minutes ? s.minutes * 60 : null),
                  setRunning(false))
                : setRunning((r) => !r)
            }
            className={`rounded-full px-4 py-1 text-2xl font-bold tabular-nums ${left <= 0 ? "bg-danger text-white" : running ? "bg-accent text-white" : "bg-card"}`}
            title={`활동 타이머(이 단계 ${s?.minutes ?? 0}분) — 눌러서 ${left <= 0 ? "처음으로" : running ? "멈춤" : "시작"}`}
            data-stepper-timer
          >
            ⏱ {left <= 0 ? "끝! 다시" : `${mmss(left)} ${running ? "❚❚" : "▶"}`}
          </button>
        )}
        <Button icon="close" onClick={onExit}>
          나가기
        </Button>
      </div>
      <div className="flex min-h-0 flex-1">
        {/* 왼쪽 수업 과정 — 눌러서 바로 그 단계로(2026-11-30 선생님 "앞으로만 넘기면 돌아오기 불편") */}
        <nav
          aria-label="수업 과정"
          data-stepper-nav
          className="w-[min(22rem,24vw)] shrink-0 overflow-y-auto border-r border-rule px-3 py-[2vh]"
        >
          {[
            { n: -1, icon: "🎯", title: "시작 · 오늘의 목표", minutes: 0 },
            ...spec.sections.map((x, n) => ({
              n,
              icon: LESSON_SECTION_ICON[x.kind],
              title: x.title,
              minutes: x.minutes ?? 0,
            })),
          ].map((it) => (
            <button
              key={it.n}
              type="button"
              aria-current={it.n === i ? "step" : undefined}
              onClick={() => setI(it.n)}
              className={`mb-1.5 flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[clamp(0.9rem,1.2vw,1.25rem)] leading-snug transition ${it.n === i ? "border-accent bg-accent text-white" : "border-line bg-card hover:border-bar"}`}
            >
              <span aria-hidden="true">{it.icon}</span>
              <span className="min-w-0 flex-1">{it.title}</span>
              {it.minutes > 0 && (
                <span
                  className={`shrink-0 text-[0.8em] ${it.n === i ? "text-white/80" : "text-sub"}`}
                >
                  {it.minutes}분
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-[4vw] py-[3vh]">
          {s === null ? (
            <div>
              <p className="text-[2.2vw] text-sub">
                {[spec.subject, spec.grade, spec.unit]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <h1 className="mt-2 text-[4.5vw] leading-tight font-bold">
                {spec.title}
              </h1>
              {spec.goals.length > 0 && (
                <div className="mt-[4vh] rounded-xl border border-l-8 border-line border-l-bar bg-card p-[2vw]">
                  <p className="text-[2.2vw] font-bold">🎯 오늘의 목표</p>
                  <ul className="mt-2 list-disc pl-[3vw] text-[2.6vw]">
                    {spec.goals.map((g) => (
                      <li key={g}>{g}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div>
              <p className="text-[1.8vw] font-bold text-sub">
                {LESSON_SECTION_LABEL[s.kind]} · {i + 1}/{spec.sections.length}
              </p>
              <h2 className="mt-1 text-[4vw] leading-tight font-bold">
                {s.title}
              </h2>
              {s.body && (
                <p className="mt-[3vh] text-[2.6vw] leading-relaxed whitespace-pre-wrap">
                  {s.body}
                </p>
              )}
              {s.kind === "video" && !s.video && (
                <div
                  className="mt-[3vh] rounded-xl border-2 border-dashed border-line p-[2vw] text-[1.8vw] text-sub"
                  data-video-hole
                >
                  🎬 영상 자리예요 — 수업자료 창의{" "}
                  <b className="text-ink">[영상 넣기]</b>에 유튜브 주소와 구간을
                  넣으면 여기에 나와요.
                  {s.links?.[0] && (
                    <a
                      className="ml-2 text-accent underline"
                      href={s.links[0].url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      유튜브에서 찾기 ↗
                    </a>
                  )}
                </div>
              )}
              {s.video && (
                <div className="mt-[3vh] aspect-video max-h-[60vh] overflow-hidden rounded-xl bg-black">
                  <iframe
                    className="size-full border-0"
                    src={`https://www.youtube-nocookie.com/embed/${s.video.id}?${[s.video.start ? `start=${s.video.start}` : "", s.video.end ? `end=${s.video.end}` : "", "rel=0"].filter(Boolean).join("&")}`}
                    title={s.title}
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                  />
                </div>
              )}
              {s.steps && (
                <ol className="mt-[3vh] list-decimal space-y-[1.5vh] pl-[4vw] text-[2.6vw]">
                  {s.steps.map((x, n) => (
                    <li key={n}>{x}</li>
                  ))}
                </ol>
              )}
              {s.questions && (
                <ol className="mt-[3vh] list-decimal space-y-[1.5vh] pl-[4vw] text-[2.6vw]">
                  {s.questions.map((q, n) => (
                    <li key={n}>{q.q}</li>
                  ))}
                </ol>
              )}
              {s.quiz_url && (
                <QuizQr
                  url={
                    s.quiz_url.startsWith("/")
                      ? `${location.origin}${s.quiz_url}`
                      : s.quiz_url
                  }
                />
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 px-6 py-4">
        <Button
          icon="prev"
          disabled={i < 0}
          onClick={() => setI((x) => Math.max(-1, x - 1))}
        >
          이전
        </Button>
        <Button
          icon="next"
          tone="primary"
          disabled={i >= spec.sections.length - 1}
          onClick={() => setI((x) => Math.min(spec.sections.length - 1, x + 1))}
        >
          다음
        </Button>
      </div>
    </div>
  );
}

function QuizQr({ url }: { url: string }) {
  const grid = qrMatrix(url);
  if (!grid) return null;
  const { size, d } = qrSvgPath(grid);
  return (
    <div className="mt-[3vh] flex items-center gap-[3vw]">
      <svg
        viewBox={`-2 -2 ${size + 4} ${size + 4}`}
        className="size-[22vh] rounded-xl bg-white"
        role="img"
        aria-label="QR 코드"
      >
        <path d={d} fill="#111" />
      </svg>
      <p className="text-[2vw] break-all">{url}</p>
    </div>
  );
}

export function LessonPanel({ lessonId }: { lessonId: string }) {
  const close = useApp((s) => s.close);
  const toast = useApp((s) => s.toast);
  const openAi = useApp((s) => s.openAi);
  const { data } = useLessons();
  const lesson = data?.find((l) => l.id === lessonId);
  const [view, setView] = useState<"teacher" | "student">("teacher");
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
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const tv = () => {
    if (lesson.mode === "template" && lesson.spec) return setStepping(true);
    // 움직이는 활동은 틀 문서를 새 창 전체 화면으로
    window.open(
      `/api/lessons/${lesson.id}/frame?view=student`,
      "_blank",
      "noopener",
    );
  };
  const qr = lesson.publish_url ? qrMatrix(lesson.publish_url) : null;
  return (
    <>
      {stepping && lesson.spec && (
        <Stepper spec={lesson.spec} onExit={() => setStepping(false)} />
      )}
      <ClassSheet
        title={lesson.title}
        icon="image"
        onClose={close}
        width={1100}
        huge
        flush
      >
        <div className="flex h-full flex-col" data-lesson-panel>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-rule px-3 py-2">
            <div
              role="tablist"
              className="flex rounded-full bg-ground p-0.5 text-sm"
            >
              {(["teacher", "student"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-full px-3 py-1 ${view === v ? "bg-card font-bold shadow-sm" : "text-sub"}`}
                >
                  {v === "teacher" ? "교사용" : "학생용"}
                </button>
              ))}
            </div>
            <span className="flex-1" />
            <Button icon="expand" tone="primary" onClick={tv}>
              교실 화면으로
            </Button>
            {lesson.mode === "template" && !LOCAL_TRACK && (
              <Button
                icon="download"
                onClick={() =>
                  window.open(
                    `/api/lessons/${lesson.id}/frame?view=${view}`,
                    "_blank",
                    "noopener",
                  )
                }
              >
                인쇄용 열기
              </Button>
            )}
            {!LOCAL_TRACK && (
              // HTML 한 파일로(글꼴까지 넣어 인터넷 없이도 열림 — 2026-11-30 "HTML 로 결과를 빼 주고")
              <Button
                icon="save"
                onClick={() =>
                  (location.href = `/api/lessons/${lesson.id}/frame?download=1`)
                }
              >
                HTML 파일로 받기
              </Button>
            )}
            {lesson.mode === "template" && lesson.spec && (
              <Button icon="image" onClick={() => setAddVideo((x) => !x)}>
                영상 넣기
              </Button>
            )}
            <Button
              icon="edit"
              onClick={() => {
                close();
                openAi(
                  `수업자료 "${lesson.title}"(id: ${lesson.id}) 고쳐 줘 — `,
                );
              }}
            >
              AI 로 고치기
            </Button>
          </div>
          {addVideo && lesson.spec && (
            <VideoForm lesson={lesson} onDone={() => setAddVideo(false)} />
          )}
          <div className="flex min-h-0 flex-1">
            <LessonFrame
              lesson={lesson}
              view={view}
              className="min-h-0 flex-1 border-0 bg-white"
            />
            {!LOCAL_TRACK && (
              <aside className="w-64 shrink-0 space-y-2 overflow-y-auto border-l border-rule p-3 text-sm">
                <p className="font-bold">학생 링크</p>
                {lesson.publish_url ? (
                  <>
                    {qr && (
                      <svg
                        viewBox={`-2 -2 ${qrSvgPath(qr).size + 4} ${qrSvgPath(qr).size + 4}`}
                        className="w-full rounded-lg bg-white"
                        role="img"
                        aria-label="학생 링크 QR"
                      >
                        <path d={qrSvgPath(qr).d} fill="#111" />
                      </svg>
                    )}
                    <a
                      href={lesson.publish_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-xs break-all text-accent underline"
                      data-lesson-link
                    >
                      {lesson.publish_url}
                    </a>
                    <Button
                      icon="paste"
                      className="w-full"
                      onClick={() =>
                        void navigator.clipboard
                          ?.writeText(lesson.publish_url!)
                          .then(
                            () => useApp.getState().toast("링크를 복사했어요"),
                            () =>
                              window.prompt(
                                "이 주소를 복사하세요",
                                lesson.publish_url!,
                              ),
                          )
                      }
                    >
                      링크 복사
                    </Button>
                    {lesson.publish_expires && (
                      <p className="text-xs text-sub">
                        {new Date(lesson.publish_expires).toLocaleDateString(
                          "ko-KR",
                        )}
                        까지
                      </p>
                    )}
                    {lesson.changed && (
                      <Notice tone="info">
                        고친 내용이 링크에 아직 안 보여요 — [다시 게시]
                      </Notice>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        icon="send"
                        tone={lesson.changed ? "primary" : undefined}
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => api.post(`/lessons/${lesson.id}/publish`, {}),
                            "다시 게시했어요",
                          )
                        }
                      >
                        다시 게시
                      </Button>
                      <Button
                        icon="close"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () =>
                              api.post(`/lessons/${lesson.id}/unpublish`, {}),
                            "학생 링크를 껐어요",
                          )
                        }
                      >
                        링크 끄기
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs leading-relaxed text-sub">
                      학생이 QR 로 여는 페이지예요. 정답·교사 메모는 빠지고,
                      30일 뒤 닫혀요.
                    </p>
                    <Button
                      icon="send"
                      tone="primary"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => api.post(`/lessons/${lesson.id}/publish`, {}),
                          "학생 링크를 열었어요",
                        )
                      }
                    >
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
function VideoForm({
  lesson,
  onDone,
}: {
  lesson: LessonDto;
  onDone: () => void;
}) {
  const toast = useApp((s) => s.toast);
  const secs = lesson.spec?.sections ?? [];
  const holeAt = secs.findIndex((x) => x.kind === "video" && !x.video);
  const [url, setUrl] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [at, setAt] = useState<number>(
    holeAt >= 0 ? holeAt : Math.min(0, secs.length - 1),
  );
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
      toast("영상을 넣었어요 — 학생 링크에도 바로 보여요");
      onDone();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const inp = "h-9 rounded-lg border bg-card px-2 text-sm";
  return (
    <div
      className="flex shrink-0 flex-wrap items-end gap-2 border-b border-rule bg-ground px-3 py-2 text-sm"
      data-video-form
    >
      <label className="flex min-w-60 flex-1 flex-col gap-0.5">
        <span className="text-xs text-sub">유튜브 주소</span>
        <input
          className={inp}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://youtu.be/…"
          autoFocus
        />
      </label>
      <label className="flex w-24 flex-col gap-0.5">
        <span className="text-xs text-sub">시작</span>
        <input
          className={inp}
          value={start}
          onChange={(e) => setStart(e.target.value)}
          placeholder="1:00"
        />
      </label>
      <label className="flex w-24 flex-col gap-0.5">
        <span className="text-xs text-sub">끝</span>
        <input
          className={inp}
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          placeholder="2:30"
        />
      </label>
      <label className="flex min-w-44 flex-col gap-0.5">
        <span className="text-xs text-sub">넣을 자리</span>
        <select
          className={inp}
          value={at}
          onChange={(e) => setAt(Number(e.target.value))}
        >
          <option value={-1}>맨 앞</option>
          {secs.map((x, i) => (
            <option key={i} value={i}>
              {x.kind === "video" && !x.video
                ? `🎬 영상 자리: ${x.title}`
                : `「${x.title}」 뒤`}
            </option>
          ))}
        </select>
      </label>
      <Button
        icon="check"
        tone="primary"
        disabled={busy || !url.trim()}
        onClick={() => void save()}
      >
        넣기
      </Button>
      <a
        className="pb-2 text-xs text-accent underline"
        href={`https://www.youtube.com/results?search_query=${encodeURIComponent([lesson.subject, lesson.title].filter(Boolean).join(" "))}`}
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
  const day = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000);
  if (diff === 0) return "오늘";
  if (diff === 1) return "어제";
  return d.toLocaleDateString("ko-KR", {
    month: "long",
    day: "numeric",
    weekday: "short",
    ...(d.getFullYear() !== new Date().getFullYear()
      ? { year: "numeric" }
      : {}),
  });
}

/** 수업 보관함 — 만든 날짜별로 차곡차곡(2026-11-30 선생님), 열기·링크·복제·지우기 */
export function LessonsPanel() {
  const close = useApp((s) => s.close);
  const replace = useApp((s) => s.replace);
  const toast = useApp((s) => s.toast);
  const openAi = useApp((s) => s.openAi);
  const { data = [], isLoading } = useLessons();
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
      toast(errorMessage(e), "error");
    }
  };
  return (
    <Sheet title="수업 보관함" icon="archive" onClose={close} width={760} tall>
      <div className="space-y-4 p-4" data-lessons>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-sub">
            AI 로 만든 수업자료가 만든 날짜별로 쌓여요. 자료마다 학생 링크(HTML
            페이지)가 있고, 지난 자료를 복제해 다음 차시로 고쳐 쓰세요.
          </p>
          <Button
            icon="sparkle"
            tone="primary"
            onClick={() => {
              close();
              openAi("수업자료 만들어 줘 — 과목·학년·주제: ");
            }}
          >
            새로 만들기
          </Button>
        </div>
        {isLoading ? (
          <Empty>불러오는 중</Empty>
        ) : data.length === 0 ? (
          <Empty>
            아직 수업자료가 없어요. AI 에게 "○학년 ○○ 수업자료 만들어 줘"라고 해
            보세요.
          </Empty>
        ) : (
          [...groups].map(([k, list]) => (
            <section key={k}>
              <h3 className="mb-1.5 text-sm font-bold text-accent">{k}</h3>
              <ul className="space-y-1">
                {list.map((l) => (
                  <li
                    key={l.id}
                    className="flex items-center gap-2 rounded-lg bg-ground px-2.5 py-1.5 text-sm"
                  >
                    <Icon
                      name={l.mode === "free" ? "sparkle" : "image"}
                      size={14}
                      className="shrink-0 text-accent"
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left font-medium hover:underline"
                      onClick={() =>
                        replace({ kind: "lesson", lessonId: l.id })
                      }
                    >
                      {l.lesson_no ? `${l.lesson_no}차시 · ` : ""}
                      {l.title}
                    </button>
                    {[l.subject, l.grade, l.unit].some(Boolean) && (
                      <span className="hidden shrink-0 text-xs text-sub sm:inline">
                        {[l.subject, l.grade, l.unit]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                    {l.publish_url && (
                      <a
                        href={l.publish_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0"
                        title="학생 링크(HTML 페이지) 열기"
                      >
                        <Tag tone="accent">링크</Tag>
                      </a>
                    )}
                    <button
                      type="button"
                      className="shrink-0 text-xs text-sub hover:text-accent"
                      title="지금 보드에 이 수업자료 카드를 다시 놓아요"
                      onClick={() =>
                        void act(
                          () =>
                            api
                              .post("/blocks", {
                                type: "lesson",
                                title: l.title.slice(0, 60),
                                config: { lesson_id: l.id },
                              })
                              .then(() => refresh("board")),
                          "보드에 놓았어요",
                        )
                      }
                    >
                      보드에 놓기
                    </button>
                    <button
                      type="button"
                      className="shrink-0 text-xs text-sub hover:text-accent"
                      onClick={() =>
                        void act(
                          () => api.post(`/lessons/${l.id}/duplicate`, {}),
                          "복제했어요",
                        )
                      }
                    >
                      복제
                    </button>
                    <button
                      type="button"
                      className="shrink-0 text-xs text-sub hover:text-danger"
                      onClick={() =>
                        void act(() => api.del(`/lessons/${l.id}`), "지웠어요")
                      }
                    >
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
export function openCreatedLesson(
  touched: { entity: string; id: string }[] | undefined,
): boolean {
  const id = touched?.find((t) => t.entity === "lessons")?.id;
  if (!id) return false;
  const app = useApp.getState();
  app.closeAi();
  void reload().then(() => app.open({ kind: "lesson", lessonId: id }));
  return true;
}
