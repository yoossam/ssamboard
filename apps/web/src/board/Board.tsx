import { bigFilesToRefs, RefDropZone, TOO_BIG_TO_ATTACH } from './refs';
import { useSuggestions } from '../panels/Auto';
import { VoiceButton } from '../ai/Voice';
import { NOTICE_PROMPT } from '../lib/prompts';
import { QuickAddButton } from './quickadd';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import GridLayout from 'react-grid-layout';
import { createPortal } from 'react-dom';
import {
  blockBg,
  boardBg,
  GRID_COLS,
  memoColor,
  MIN_BLOCK_SIZE,
  mobileOrder,
  SHAREABLE_BLOCKS,
  titleColor,
  type BlockDto,
  type BoardDto,
  type GridPos,
  BOARD_KINDS,
  BOARD_KIND_LABEL,
  isCollapsed,
  STICKER_SIZE,
  DEFAULT_BLOCK_SIZE,
  nearestFree,
  overlaps,
  paintOf,
  titlePaint,
  followUps,
} from '@jarvis/shared';
import { BLOCK_ICON, Icon } from '../components/Icon';
import { Button, CountBadge, Empty, IconButton, useIsPhone, useSize } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { keys, queryClient, refresh, useBoard, useCommands, useEvents, useNotifications, useSettings, useTasks, boardKey, useCost } from '../lib/data';
import { dateLabel, dayKey } from '../lib/format';
import { FILE_ACCEPT, filesFrom, googleLinksOnly, MAX_FILES, MAX_IMAGES, readAttachedFile, shrinkImage, splitFiles } from '../lib/images';
import { useApp } from '../lib/store';
import { showOnBoard } from '../lib/results';
import { BlockBody, BlockCount, PhoneTasks, TileLines } from './blocks';
import { LinksBody } from './links';
import { BlockStyleButton } from './memo';
import { MenuBar, MenuBlockBody } from '../menu/menu';

// 한 페이지 보드(ONE-1). PC는 24칸 격자에 블록을 놓고, 휴대폰은 2열 타일로 보여준다.

const GAP = 10;
/** 화면 높이를 격자 16줄로 나눈다. 기본 배치(블록 높이 8줄 × 2단)가 스크롤 없이 한 화면에 들어온다. */
const ROWS_PER_SCREEN = 16;
/** 화면이 낮아도 한 줄은 이만큼은 된다(그보다 낮으면 보드가 세로로 스크롤된다). */
const MIN_ROW_HEIGHT = 16;
const AI_PANEL_WIDTH = 420;

interface Item extends GridPos {
  i: string;
  static?: boolean;
  minW?: number;
  minH?: number;
  isDraggable?: boolean;
  isResizable?: boolean;
}

/**
 * 모든 블록은 배치 편집을 켜지 않아도 옮기고 모서리를 끌어 크기를 바꾼다(2026-11-27 "크기를 자유자재로").
 * 옮기기는 머리줄 왼쪽 손잡이(⠿)를 잡을 때만 — 제목·단추를 누르다 블록이 밀리지 않게(2026-11-28 UX 토론 H, 선생님 결정을 지킨 수정안).
 * 고정한 블록은 자리만 붙박이고 크기는 바꿀 수 있다.
 */
const toItems = (blocks: BlockDto[]): Item[] =>
  blocks.map((b) => {
    const min = isCollapsed(b.config) ? { w: 2, h: 1 } : (MIN_BLOCK_SIZE[b.type] ?? MIN_BLOCK_SIZE.tasks);
    // 자리 고정한 블록은 움직이지 않는다 — 다른 블록에 밀리지도 않는다(static)
    return { i: b.id, ...b.layout_lg, minW: min.w, minH: min.h, isDraggable: !b.pinned, isResizable: !b.pinned, static: b.pinned };
  });
const samePos = (a: GridPos, b: GridPos) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * 다른 블록을 밀지 않는 격자(preventCollision)는 크기를 키우다 옆 블록에 닿으면 가로·세로를 둘 다 되돌린다.
 * 그래서 대각선으로 끌면 옆 블록 곁에서 전혀 커지지 않는다 — 닿은 쪽만 그 앞에서 멈추고 다른 쪽은 계속 바뀌게 한다(2026-11-30).
 */
class NoPushGrid extends GridLayout {
  constructor(props: ConstructorParameters<typeof GridLayout>[0]) {
    super(props);
    const self = this as unknown as { state: { layout: Item[] }; onResize: (i: string, w: number, h: number, opts: { handle?: string }) => void };
    const orig = self.onResize;
    self.onResize = (i, w, h, opts) => {
      const me = self.state.layout.find((l) => l.i === i);
      if (me && (opts?.handle ?? 'se') === 'se') {
        const hits = (cw: number, ch: number) => self.state.layout.some((o) => o.i !== i && overlaps({ x: me.x, y: me.y, w: cw, h: ch }, o));
        while (w > me.w && hits(w, me.h)) w--;
        while (h > me.h && hits(w, h)) h--;
      }
      orig(i, w, h, opts);
    };
  }
}

function patchBoard(update: (blocks: BlockDto[]) => BlockDto[]): void {
  queryClient.setQueryData<BoardDto>(boardKey(), (board) => board && { ...board, blocks: update(board.blocks) });
}

export async function togglePin(block: BlockDto): Promise<void> {
  patchBoard((blocks) => blocks.map((b) => (b.id === block.id ? { ...b, pinned: !block.pinned } : b)));
  try {
    await api.patch(`/blocks/${block.id}`, { pinned: !block.pinned });
  } catch (e) {
    useApp.getState().toast(errorMessage(e), 'error');
    void refresh('board');
  }
}

/**
 * 스티커로 접기·펼치기(모든 블록 — 2026-11-28). 접을 때 지금 크기를 기억해 두고 작게, 펼칠 때 그 크기로(지금 자리에서).
 * 펼친 크기가 오른쪽 끝을 넘으면 안으로 당긴다. 다른 블록과 겹치면 다른 블록은 그대로 두고 이 블록이 가장 가까운 빈 자리로(2026-11-30).
 */
export async function toggleCollapse(block: BlockDto): Promise<void> {
  const cur = block.layout_lg;
  const collapsing = !isCollapsed(block.config);
  const was = block.config.expanded_layout as GridPos | undefined;
  // 펼칠 때 스티커 자리·크기를 기억해 두었다가 다시 접으면 그 자리로 돌아간다(2026-11-28 선생님)
  const sticker = block.config.sticker_layout as GridPos | undefined;
  const size = collapsing ? { w: sticker?.w ?? STICKER_SIZE.w, h: sticker?.h ?? STICKER_SIZE.h } : { w: was?.w ?? DEFAULT_BLOCK_SIZE[block.type].w, h: was?.h ?? DEFAULT_BLOCK_SIZE[block.type].h };
  const at = collapsing && sticker ? sticker : cur;
  const others = (queryClient.getQueryData<BoardDto>(boardKey())?.blocks ?? []).filter((b) => b.id !== block.id).map((b) => b.layout_lg);
  const layout_lg: GridPos = nearestFree(others, { x: at.x, y: at.y, w: size.w, h: size.h });
  const config = collapsing ? { collapsed: true, expanded_layout: cur } : { collapsed: false, sticker_layout: cur };
  patchBoard((blocks) => blocks.map((b) => (b.id === block.id ? { ...b, layout_lg, config: { ...b.config, ...config } } : b)));
  try {
    await api.patch(`/blocks/${block.id}`, { config, layout_lg });
  } catch (e) {
    useApp.getState().toast(errorMessage(e), 'error');
  } finally {
    void refresh('board');
  }
}

/**
 * 접힌 블록(스티커): 아이콘·제목·건수만. 누르면 크게 보기 창, [펼치기]로 원래 크기.
 * 모서리로 크기를 바꿀 수 있고, 글자는 스티커 높이에 맞춰 커지고 작아진다(2026-11-28 선생님).
 */
function StickerCard({ block }: { block: BlockDto }) {
  const open = useApp((s) => s.open);
  const isSelected = useApp((s) => s.selected.includes(block.id));
  const lit = useApp((s) => s.highlight.includes(block.id));
  const [ref, size] = useSize<HTMLElement>();
  const paint = paintOf(block);
  // 높이의 약 40%(14~56px), 아주 좁으면 너비로도 줄인다
  const font = size.height ? Math.round(Math.max(14, Math.min(56, size.height * 0.42, size.width / 9))) : 16;
  return (
    <article
      ref={ref}
      data-memo={paint.memo}
      data-dark={paint.dark ? '' : undefined}
      style={{ ...paint.style, fontSize: font } as CSSProperties}
      className={`flex h-full items-center gap-1 overflow-hidden rounded-xl border pr-0.5 pl-1.5 shadow-sm text-ink ${paint.paper ? 'memo-paper' : 'bg-card'} ${ringOf(isSelected, lit)}`}
    >
      <Grip block={block} />
      <button
        type="button"
        className="no-drag flex min-w-0 flex-1 items-center gap-[0.4em] self-stretch text-left leading-none"
        title="눌러서 크게 보기"
        onClick={() => open(block.type === 'menu' ? { kind: 'menu-drawer' } : { kind: 'block', blockId: block.id })}
      >
        <Icon name={BLOCK_ICON[block.type]} size={Math.round(font * 1.1)} className="shrink-0 text-accent" />
        <span data-title-color={titlePaint(block.config.title_color).attr} style={titlePaint(block.config.title_color).style} className="min-w-0 truncate font-bold">
          {block.title}
        </span>
        <BlockCount block={block} />
      </button>
      {/* 접어 둔 채로도 색을 바꾼다(2026-11-28 선생님) — 블록 ⋯ 의 꾸미기와 같은 창 */}
      <span className="no-drag flex shrink-0">
        <BlockStyleButton block={block} label="색 바꾸기(바탕·제목)" className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink/60 hover:bg-black/5 hover:text-ink" />
      </span>
      <IconButton icon="expand" label="펼치기" size={Math.max(28, Math.min(40, Math.round(font * 1.6)))} className="no-drag" onClick={() => void toggleCollapse(block)} />
    </article>
  );
}

/** 업무 | 수업 보드 전환(기기마다 기억 — 교실 TV 와 휴대폰이 따로 — 2026-11-28 두 보드) */
/** 업무·수업 단축키(2026-11-29 선생님): Alt+1 업무 · Alt+2 수업 · Alt+\` 오가기(맥은 ⌥). 글 쓰는 칸에서도 된다(Alt 조합이라 글자와 안 겹침) */
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const BOARD_KEY_HINT = isMac ? '⌥1 업무 · ⌥2 수업 · ⌥` 오가기' : 'Alt+1 업무 · Alt+2 수업 · Alt+` 오가기';

function BoardSwitch() {
  const kind = useApp((s) => s.boardKind);
  const setBoardKind = useApp((s) => s.setBoardKind);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // e.code 로 본다 — 맥의 ⌥ 는 글자(¡ 등)를 만들어 e.key 가 바뀐다
      const cur = useApp.getState().boardKind;
      const next = e.code === 'Digit1' ? 'work' : e.code === 'Digit2' ? 'class' : e.code === 'Backquote' ? (cur === 'work' ? 'class' : 'work') : null;
      if (!next) return;
      e.preventDefault();
      if (next !== cur) setBoardKind(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setBoardKind]);
  const key = isMac ? '⌥' : 'Alt+';
  return (
    <>
      <div role="tablist" aria-label="보드" className="ml-1 flex h-8 shrink-0 items-center rounded-full border bg-ground p-0.5">
        {BOARD_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            title={`${BOARD_KIND_LABEL[k]} 보드 (${BOARD_KEY_HINT})`}
            aria-keyshortcuts={k === 'work' ? 'Alt+1' : 'Alt+2'}
            onClick={() => kind !== k && setBoardKind(k)}
            className={`h-7 rounded-full px-3 text-sm font-bold transition ${kind === k ? 'bg-accent text-white shadow-sm' : 'text-sub hover:text-ink'}`}
          >
            {BOARD_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {/* 단축키를 버튼 오른쪽에 늘 보이게(2026-11-30 선생님) — 휴대폰은 자판이 없어 숨김 */}
      <span className="hidden shrink-0 text-xs whitespace-nowrap text-sub md:inline" aria-hidden="true" data-board-keys>
        <kbd className="rounded border bg-card px-1 font-sans">{key}1</kbd> 업무 · <kbd className="rounded border bg-card px-1 font-sans">{key}2</kbd> 수업
      </span>
    </>
  );
}

/**
 * AI 비용 칩(2026-11-28 세 모델 토론 2번): 입력줄 안에 이번 달 추정액. 한도 80% 넘으면 붉게.
 * 누르면 설정 → 일반(사용량 표). 금액은 토큰 × 가격표로 계산한 추정이라 '추정'이라고 쓴다.
 */
function CostChip() {
  const { data } = useCost();
  const open = useApp((s) => s.open);
  if (!data) return null;
  const ratio = data.budget > 0 ? data.month_cost / data.budget : 0;
  const money = (v: number) => `$${v < 0.01 && v > 0 ? '<0.01' : v.toFixed(2)}`;
  const tip = `이번 달 AI 비용(추정) ${money(data.month_cost)} / 한도 $${data.budget}${data.last_cost !== null ? ` · 마지막 요청 약 ${money(data.last_cost)}` : ''}\n토큰 수 × 가격표로 계산한 추정이에요. 정확한 청구는 Claude Console·OpenAI 대시보드에서.`;
  return (
    <button
      type="button"
      data-cost-chip
      title={tip}
      aria-label={tip}
      onClick={() => open({ kind: 'settings', tab: 'general' })}
      className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap tabular-nums ${ratio >= 0.8 ? 'bg-danger/10 text-danger' : 'bg-tag text-tagink hover:text-accent'}`}
    >
      {ratio >= 0.8 ? '⚠ ' : ''}
      {money(data.month_cost)}
    </button>
  );
}

function TopBar() {
  const open = useApp((s) => s.open);
  const phone = useIsPhone();
  const editMode = useApp((s) => s.editMode);
  const setEditMode = useApp((s) => s.setEditMode);
  const boardKind = useApp((s) => s.boardKind);
  return (
    <header className="z-20 shrink-0 border-b bg-card">
      {/* 머리말은 얇게(2026-11-27 "로고 최소화, 화면 전체를 다 쓰게") — 이름·날짜는 작게, 단추는 오른쪽에 모은다 */}
      <div className="flex h-10 items-center gap-1 px-1">
        <IconButton icon="menu" label="메뉴" size={36} onClick={() => open({ kind: 'menu' })} />
        <h1 className="shrink-0 text-sm font-bold whitespace-nowrap text-accent">쌤보드</h1>
        <BoardSwitch />
        {/* 내 메뉴(위쪽 바로가기) — 휴대폰은 아래 한 줄 */}
        {phone ? <span className="flex-1" /> : <MenuBar />}
        {/* 블록 바로 넣기(2026-11-28 선생님 "자주 쓰는 블록은 바로") */}
        <QuickAddButton compact={phone} />
        {/* 도움말: 지금 보드에서 할 수 있는 일(2026-11-28 선생님 "직관적으로 도움말이라고") */}
        <button
          type="button"
          onClick={() => open({ kind: 'abilities' })}
          aria-label="도움말"
          title="지금 보드에서 할 수 있는 일"
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-ink hover:bg-tint"
        >
          <Icon name="info" size={18} className="text-accent" />
          {!phone && '도움말'}
        </button>
        {/* 수업 보관함(2026-11-30 선생님 "만든 수업자료를 저장했다 다시 불러오는 곳을 오른쪽 위에") — 수업 보드에서만 */}
        {boardKind === 'class' && (
          <button
            type="button"
            onClick={() => open({ kind: 'lessons' })}
            aria-label="수업 보관함"
            title="만든 수업자료 — 날짜별, 다시 보드에 놓기·복제"
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-ink hover:bg-tint"
            data-lessons-button
          >
            <Icon name="archive" size={18} className="text-accent" />
            {!phone && '수업 보관함'}
          </button>
        )}
        <ResultsButton />
        <IconButton icon="more" label="더보기" size={36} onClick={() => open({ kind: 'more' })} />
      </div>
      {phone && <MenuBar />}
      {editMode && (
        <div className="flex h-11 items-center justify-between gap-3 border-t border-rule bg-tint pr-1.5 pl-4">
          <p className="min-w-0 truncate text-sm font-medium text-accent">배치 편집 중 · 머리줄을 끌어 옮기고 모서리로 크기를 조절합니다</p>
          <Button icon="check" tone="primary" onClick={() => setEditMode(false)}>
            완료
          </Button>
        </div>
      )}
    </header>
  );
}

/**
 * 블록 글자 배율: 블록이 작아지면 글자도 작게, 넓고 높으면 조금 크게. 너비 380px·높이 260px 이면 1.
 * 읽기 어렵지 않게 0.88(본문 약 13px) 아래로는 줄이지 않고, 1.15 위로는 키우지 않는다.
 */
export const BLOCK_SCALE_MIN = 0.88;
export const BLOCK_SCALE_MAX = 1.15;
export function blockScale(size: { width: number; height: number }): number {
  if (!size.width || !size.height) return 1;
  const s = Math.min(size.width / 380, size.height / 260);
  return Math.round(Math.min(BLOCK_SCALE_MAX, Math.max(BLOCK_SCALE_MIN, s)) * 100) / 100;
}

/** 블록을 큰 창으로(제목을 누를 때) */
const openBig = (block: BlockDto) => useApp.getState().open({ kind: 'block', blockId: block.id });

/** 위쪽 줄의 [처리 결과] — 승인을 기다리는 것이 있으면 숫자를 단다(2026-11-28 UX 토론 A) */
function ResultsButton() {
  const open = useApp((s) => s.open);
  const phone = useIsPhone();
  const { data } = useCommands();
  const waiting = data?.filter((c) => c.status === 'proposed').length ?? 0;
  // 끝낸 일 가운데 남은 일(안 받은 파일 등)이 있는 것 — 승인 대기보다 약하게(2026-11-28 세 모델 토론 1번)
  const pending = data?.filter((c) => c.status !== 'proposed' && followUps(c).length > 0).length ?? 0;
  return (
    <button
      type="button"
      onClick={() => open({ kind: 'results' })}
      aria-label={`처리 결과${waiting > 0 ? ` · 승인 대기 ${waiting}건` : ''}${pending > 0 ? ` · 남은 일 ${pending}건` : ''}`}
      title="AI 에게 맡긴 일의 결과(파일·링크·되돌리기)"
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-ink hover:bg-tint"
    >
      <Icon name="archive" size={18} className="text-accent" />
      {!phone && '처리 결과'}
      {waiting > 0 ? <CountBadge n={waiting} alert /> : pending > 0 && <CountBadge n={pending} />}
    </button>
  );
}

/** 오늘 확인할 것 한 줄(2026-11-28 UX 토론 B) — 0건은 숨기고, 다 0이면 줄도 없다. 누르면 그 블록·창으로. */
function TodayBar({ blocks }: { blocks: BlockDto[] }) {
  const open = useApp((s) => s.open);
  const toast = useApp((s) => s.toast);
  const { data: tasks = [] } = useTasks();
  const { data: events = [] } = useEvents();
  const { data: notis = [] } = useNotifications();
  const { data: cmds = [] } = useCommands();
  const now = Date.now();
  const today = dayKey(new Date());
  const openTasks = tasks.filter((t) => t.status === 'open' && t.due_at);
  const overdue = openTasks.filter((t) => new Date(t.due_at!).getTime() < now).length;
  const dueToday = openTasks.filter((t) => new Date(t.due_at!).getTime() >= now && dayKey(t.due_at!) === today).length;
  const eventsLeft = events.filter((e) => dayKey(e.start_at) === today && new Date(e.end_at ?? e.start_at).getTime() >= now).length;
  const unread = notis.filter((n) => n.status === 'unread').length;
  const waiting = cmds.filter((c) => c.status === 'proposed').length;
  const { data: sugg = [] } = useSuggestions();
  const flashType = (type: BlockDto['type'], what: string) => {
    const ids = blocks.filter((b) => b.type === type).map((b) => b.id);
    if (ids.length === 0) return toast(`보드에 ${what} 블록이 없습니다. ⋯ → 블록 추가에서 넣을 수 있습니다`, 'error');
    showOnBoard({ touched: ids.map((id) => ({ entity: 'blocks', id })) });
  };
  const chips = [
    { n: waiting, label: '승인 대기', tone: 'accent', go: () => open({ kind: 'results', only: 'proposed' }) },
    // 오늘의 제안(2026-11-29 — 행사 1주 전·되풀이·공문 요약)
    { n: sugg.length, label: '제안', tone: 'accent', go: () => open({ kind: 'suggestions' }) },
    { n: overdue, label: '마감 지남', tone: 'danger', go: () => flashType('tasks', '할 일') },
    { n: dueToday, label: '오늘 마감', tone: 'plain', go: () => flashType('tasks', '할 일') },
    { n: eventsLeft, label: '오늘 남은 일정', tone: 'plain', go: () => flashType('events', '일정') },
    { n: unread, label: '안 읽은 알림', tone: 'plain', go: () => open({ kind: 'notifications' }) },
  ].filter((c) => c.n > 0);
  // 날짜는 위쪽 줄에서 이 줄로(2026-11-29 UX 합의 3) — 확인할 것이 없어도 날짜는 보인다
  return (
    <div className={`flex h-11 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-rule bg-card px-2.5 [scrollbar-width:none]`} aria-label="오늘 확인할 것">
      <span className="shrink-0 pr-1 text-xs font-bold text-sub">{dateLabel(new Date())}</span>
      {chips.length === 0 && <span className="shrink-0 text-xs text-sub">· 오늘 확인할 것이 없어요</span>}
      <button
        type="button"
        onClick={() => open({ kind: 'week' })}
        className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-dashed px-3 text-sm whitespace-nowrap text-sub transition hover:bg-tint hover:text-accent"
      >
        <Icon name="calendar" size={14} />
        이번 주
      </button>
      <DeadlineChip tasks={tasks} onShowTasks={() => flashType('tasks', '할 일')} />
      {chips.map((c) => (
        <button
          key={c.label}
          type="button"
          onClick={c.go}
          className={`flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-sm whitespace-nowrap transition hover:bg-tint ${c.tone === 'danger' ? 'border-danger/50 text-danger' : c.tone === 'accent' ? 'border-accent/50 text-accent' : ''}`}
        >
          {c.label} <b className="tabular-nums">{c.n}</b>
        </button>
      ))}
    </div>
  );
}

/** 오늘부터 며칠 남았나(사용자 시간대 날짜 기준, 지났으면 음수) */
export function daysLeft(due: string, now = new Date()): number {
  return Math.round((Date.parse(dayKey(due)) - Date.parse(dayKey(now))) / 86_400_000);
}
export const ddayLabel = (n: number) => (n < 0 ? `D+${-n}` : n === 0 ? 'D-day' : `D-${n}`);

/**
 * 마감 D-day — 위 줄에 늘 붙어 있는 단추(2026-11-30 선생님 "블록으로 크게 볼 필요 없다, 긴박한 것만 보이고 눌러야 나오게").
 * 단추에는 가장 가까운(아직 안 지난) 마감 하나와 7일 안의 나머지 수, 누르면 마감 있는 할 일 전체가 D-day 순으로.
 * 위 줄은 옆으로 스크롤되는 상자라 펼친 목록은 화면 위(포털)에 띄운다 — 상자 안에 두면 잘린다.
 */
function DeadlineChip({ tasks, onShowTasks }: { tasks: { id: string; title: string; status: string; due_at: string | null }[]; onShowTasks: () => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => !pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setAt(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null);
    const shut = () => setAt(null);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    window.addEventListener('resize', shut);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('resize', shut);
    };
  }, [at]);
  const now = new Date();
  const list = tasks
    .filter((t) => t.status === 'open' && t.due_at)
    .map((t) => ({ ...t, n: daysLeft(t.due_at!, now) }))
    .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!));
  const next = list.find((t) => t.n >= 0);
  const soonMore = list.filter((t) => t.n >= 0 && t.n <= 7 && t !== next).length;
  const urgent = next !== undefined && next.n <= 1;
  const toggle = () => {
    if (at) return setAt(null);
    const r = btn.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 328)), top: r.bottom + 6 });
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        data-deadline-chip
        aria-expanded={!!at}
        onClick={toggle}
        title="마감 있는 할 일을 D-day 순으로"
        className={`flex h-8 max-w-72 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition hover:bg-tint ${urgent ? 'border-danger/50 text-danger' : ''}`}
      >
        <Icon name="clock" size={14} />
        {next ? (
          <>
            <b className="tabular-nums">{ddayLabel(next.n)}</b>
            <span className="truncate">{next.title}</span>
            {soonMore > 0 && <span className="text-sub">외 {soonMore}</span>}
          </>
        ) : (
          <span className="text-sub">마감 없음</span>
        )}
      </button>
      {at &&
        createPortal(
          <div ref={pop} role="dialog" aria-label="마감 D-day" data-deadline-pop style={{ left: at.left, top: at.top }} className="anim-fade fixed z-50 w-80 rounded-2xl border bg-card p-2 shadow-xl">
            <p className="px-1.5 pb-1.5 text-xs text-sub">마감 D-day · 가까운 순</p>
            {list.length === 0 ? (
              <p className="px-1.5 py-3 text-sm text-sub">마감이 있는 할 일이 없습니다</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto">
                {list.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setAt(null);
                        onShowTasks();
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-1.5 py-1.5 text-left text-sm hover:bg-tint"
                    >
                      <span className={`w-12 shrink-0 text-right text-xs font-bold tabular-nums ${t.n < 0 ? 'text-danger' : t.n <= 7 ? 'text-accent' : 'text-sub'}`}>{ddayLabel(t.n)}</span>
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <span className="shrink-0 text-xs text-sub tabular-nums">{t.due_at!.length >= 10 ? dayKey(t.due_at!).slice(5).replace('-', '/') : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/** 'AI 에 알려 주기' — 제목과 따로 있는 체크(2026-11-28 UX 토론 D). 고르면 다음 요청에 이 블록 내용을 함께 보낸다. */
function AiPick({ block }: { block: BlockDto }) {
  const isSelected = useApp((s) => s.selected.includes(block.id));
  const toggleSelected = useApp((s) => s.toggleSelected);
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      aria-label={isSelected ? 'AI 에 알려 주기 빼기' : 'AI 에 이 블록 알려 주기'}
      title={isSelected ? 'AI 에 알려 줄 블록에서 빼기' : 'AI 에 이 블록 알려 주기(다음 요청에 함께 보냅니다)'}
      onClick={() => toggleSelected(block.id)}
      className={`flex h-7 shrink-0 items-center gap-0.5 rounded-full border px-2 text-xs font-bold transition ${isSelected ? 'border-accent bg-accent text-white' : 'border-field text-sub hover:border-accent hover:text-accent'}`}
    >
      {isSelected ? <Icon name="check" size={13} /> : <Icon name="sparkle" size={13} />}AI
    </button>
  );
}

/** 머리줄 왼쪽 손잡이 — 여기를 잡아야만 옮겨진다(UX 토론 H). 고정한 블록은 핀 표시. */
function Grip({ block }: { block: BlockDto }) {
  if (block.pinned)
    return (
      <span title="자리 고정됨" className="flex w-5 shrink-0 justify-center">
        <Icon name="pin" size={15} className="text-accent" />
      </span>
    );
  return (
    <span className="block-drag -ml-1.5 flex h-9 w-6 shrink-0 cursor-grab items-center justify-center rounded text-sub/70 hover:bg-black/5 hover:text-ink active:cursor-grabbing" title="끌어서 옮기기">
      <Icon name="drag" size={16} />
    </span>
  );
}

/** 머리줄 오른쪽: [AI][⋯ 편집·공유·고정·접기·꾸미기] — 공유·크게 보기는 ⋯ 와 제목으로(2026-11-29 UX 합의 1) */
function BlockTools({ block }: { block: BlockDto }) {
  const open = useApp((s) => s.open);
  const row = 'flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-tint';
  return (
    <span className="no-drag flex shrink-0 items-center gap-0.5">
      <AiPick block={block} />
      <BlockStyleButton
        block={block}
        icon="more"
        label="더보기 — 편집·공유·고정·꾸미기"
        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink/60 hover:bg-black/5 hover:text-ink"
        actions={(close) => (
          <>
            <button
              type="button"
              className={row}
              onClick={() => {
                close();
                open({ kind: 'block-edit', blockId: block.id });
              }}
            >
              <Icon name="edit" size={18} className="text-sub" />
              블록 편집(제목·보여 줄 내용·삭제)
            </button>
            {SHAREABLE_BLOCKS.includes(block.type) && (
              <button
                type="button"
                className={row}
                onClick={() => {
                  close();
                  open({ kind: 'share', blockId: block.id });
                }}
              >
                <Icon name="link" size={18} className="text-sub" />
                공유 링크·QR
              </button>
            )}
            <button
              type="button"
              className={row}
              onClick={() => {
                close();
                void togglePin(block);
              }}
            >
              <Icon name="pin" size={18} className={block.pinned ? 'text-accent' : 'text-sub'} />
              {block.pinned ? '자리 고정 풀기' : '자리 고정'}
            </button>
            <button
              type="button"
              className={row}
              onClick={() => {
                close();
                void toggleCollapse(block);
              }}
            >
              <Icon name="modal" size={18} className="text-sub" />
              스티커로 접기(누르면 크게 보기)
            </button>
            {/* 블록 지우기를 ⋯ 바로 아래에(2026-11-30 선생님 "블록 삭제를 찾기가 매우 어렵다" — 예전엔 ⋯ → 블록 편집 → 삭제). 내 메뉴 블록은 지울 수 없다 */}
            {block.type !== 'menu' && (
              <button
                type="button"
                className={`${row} text-danger hover:bg-dangertint`}
                onClick={() => {
                  close();
                  if (!window.confirm(`「${block.title}」 블록을 지울까요?\n휴지통으로 가고, 30일 안에 되살릴 수 있어요.`)) return;
                  void api
                    .del(`/blocks/${block.id}`)
                    .then(() => refresh('board', 'trash'))
                    .then(
                      () => useApp.getState().toast('휴지통으로 보냈어요(☰ 메뉴 → 휴지통에서 되살리기)'),
                      (e) => useApp.getState().toast(errorMessage(e), 'error'),
                    );
                }}
              >
                <Icon name="trash" size={18} />
                블록 지우기
              </button>
            )}
          </>
        )}
      />
    </span>
  );
}

const ringOf = (selected: boolean, lit: boolean) => (lit ? 'flash-ring border-accent!' : selected ? 'border-accent! ring-2 ring-accent/25' : '');

/** 메모(붙임쪽지): 종이 색으로 칠하고, 손잡이를 잡아 옮긴다. */
function MemoCard({ block }: { block: BlockDto }) {
  const isSelected = useApp((s) => s.selected.includes(block.id));
  const lit = useApp((s) => s.highlight.includes(block.id));
  const [ref, size] = useSize<HTMLElement>();
  return (
    <article
      ref={ref}
      data-memo={paintOf(block).memo}
      data-dark={paintOf(block).dark ? '' : undefined}
      style={{ ...paintOf(block).style, '--fs': blockScale(size) } as CSSProperties}
      className={`memo-card memo-paper text-ink block-scale flex h-full flex-col overflow-hidden rounded-xl border shadow-sm ${ringOf(isSelected, lit)}`}
    >
      <header className="memo-bar flex h-9 shrink-0 items-center gap-1 pr-0.5 pl-2">
        <Grip block={block} />
        <h2 data-title-color={titlePaint(block.config.title_color).attr} style={titlePaint(block.config.title_color).style} className="min-w-0 flex-1 truncate text-[calc(15px*var(--fs,1))] font-bold">
          {block.title}
        </h2>
        <BlockTools block={block} />
      </header>
      <BlockBody block={block} />
    </article>
  );
}

function BlockCard({ block }: { block: BlockDto }) {
  const isSelected = useApp((s) => s.selected.includes(block.id));
  const lit = useApp((s) => s.highlight.includes(block.id));
  const paint = paintOf(block);
  const [ref, size] = useSize<HTMLElement>();
  return (
    <article
      ref={ref}
      data-memo={paint.memo}
      data-dark={paint.dark ? '' : undefined}
      style={{ ...paint.style, '--fs': blockScale(size) } as CSSProperties}
      className={`memo-card block-scale flex h-full flex-col overflow-hidden rounded-xl border text-ink ${paint.paper ? 'memo-paper' : 'bg-card'} ${ringOf(isSelected, lit)}`}
    >
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-rule pr-1 pl-2">
        <Grip block={block} />
        <Icon name={BLOCK_ICON[block.type]} size={18} className="shrink-0 text-accent" />
        {/* 제목을 누르면 크게 보기(2026-11-29 UX 합의 1) — [크게 보기] 단추를 따로 두지 않는다 */}
        <button type="button" title="눌러서 크게 보기" onClick={() => openBig(block)} className="no-drag flex min-w-0 items-center gap-1.5 rounded-md px-1 text-left hover:bg-black/5">
          <h2 data-title-color={titlePaint(block.config.title_color).attr} style={titlePaint(block.config.title_color).style} className="min-w-0 truncate text-[calc(17px*var(--fs,1))] font-bold">
            {block.title}
          </h2>
          <BlockCount block={block} />
        </button>
        <span className="flex-1" />
        <BlockTools block={block} />
      </header>
      <BlockBody block={block} />
    </article>
  );
}

function DesktopBoard({ blocks }: { blocks: BlockDto[] }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const editMode = useApp((s) => s.editMode);
  const [items, setItems] = useState<Item[]>(() => toItems(blocks));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(blocks);
  latest.current = blocks;

  /** 사용자가 마지막으로 블록을 끌어 놓은 때. 배치 편집 밖에서는 이 직후의 변경만 저장한다. */
  const droppedAt = useRef(0);
  const markDrop = () => {
    droppedAt.current = Date.now();
  };

  // 서버의 배치가 달라지면(다른 기기, AI의 변경) 그대로 따른다.
  const serverKey = JSON.stringify(blocks.map((b) => [b.id, b.layout_lg, b.pinned]));
  useEffect(() => setItems(toItems(latest.current)), [serverKey]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onLayoutChange = (next: Item[]) => {
    // 배치 편집 밖에서는 직접 끌어 놓거나 크기를 바꾼 때만 받아들인다(격자는 그 바로 뒤에 이 함수를 부른다).
    if (!editMode && Date.now() - droppedAt.current > 1000) return;
    const moved = new Map(next.map((n) => [n.i, n]));
    setItems(
      toItems(latest.current).map((item) => {
        const n = moved.get(item.i);
        return n ? { ...item, x: n.x, y: n.y, w: n.w, h: n.h } : item;
      }),
    );
    // 변경 1초 뒤에 저장한다(BRD-4).
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const changed = next
        .map((n) => ({ id: n.i, layout_lg: { x: n.x, y: n.y, w: n.w, h: n.h } }))
        .filter((n) => {
          const block = latest.current.find((b) => b.id === n.id);
          return block && !samePos(block.layout_lg, n.layout_lg);
        });
      if (changed.length === 0) return;
      patchBoard((list) => list.map((b) => ({ ...b, layout_lg: changed.find((c) => c.id === b.id)?.layout_lg ?? b.layout_lg })));
      try {
        await api.put('/boards/current/layout', { blocks: changed });
      } catch (e) {
        useApp.getState().toast(errorMessage(e), 'error');
        void refresh('board');
      }
    }, 1000);
  };

  const rowHeight = Math.max(MIN_ROW_HEIGHT, Math.floor((size.height - (ROWS_PER_SCREEN - 1) * GAP) / ROWS_PER_SCREEN));
  return (
    <div ref={ref} className="h-full">
      {size.width > 0 && (
        <NoPushGrid
          width={size.width}
          cols={GRID_COLS}
          rowHeight={rowHeight}
          margin={[GAP, GAP]}
          containerPadding={[0, 0]}
          layout={items}
          isDraggable
          isResizable
          draggableHandle=".block-drag"
          draggableCancel=".no-drag"
          // 놓은 자리 그대로(2026-11-28 선생님 "원하는 위치에 고정") — 위로 끌어 올려 빈칸을 메우지 않는다.
          // 다른 블록은 밀지 않는다: 이미 놓인 자리로는 끌어 넣을 수 없고, 크기도 옆 블록 앞에서 멈춘다(2026-11-30 선생님 "서로 간섭되지 않게,
          // 고정을 따로 누르지 않아도 자동 고정" [원인: 겹치면 격자가 밀린 블록을 아래로 비키게 해 붙여 둔 스티커가 저절로 움직임])
          compactType={null}
          preventCollision
          onDragStop={markDrop}
          onResizeStop={markDrop}
          onLayoutChange={onLayoutChange}
        >
          {blocks.map((b) => (
            <div key={b.id} data-block={b.id}>
              {isCollapsed(b.config) ? <StickerCard block={b} /> : b.type === 'memo' ? <MemoCard block={b} /> : <BlockCard block={b} />}
            </div>
          ))}
        </NoPushGrid>
      )}
    </div>
  );
}

/**
 * 휴대폰 보드: 1열 카드(2026-11-28 UX 토론 F — 2열 타일은 글이 좁아 보기만 됐다).
 * 할 일 카드는 시트를 열지 않고 바로 체크·더하기, 다른 카드는 몇 줄 미리 보기. 머리줄을 누르면 블록이 아래 시트로 열린다.
 * 머리줄을 길게 눌러 끌면 순서를 바꾸고, 그때부터 휴대폰 순서를 따로 저장한다(MOB-1·2).
 */
function PhoneBoard({ blocks }: { blocks: BlockDto[] }) {
  const [ref] = useSize<HTMLDivElement>();
  const open = useApp((s) => s.open);
  const lit = useApp((s) => s.highlight);
  const base = useMemo(() => mobileOrder(blocks).map((b) => b.id), [blocks]);
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const moved = useRef(false);
  const suppressClick = useRef(false);
  const dragging = useRef(false);
  dragging.current = dragId !== null;

  const ids = order ?? base;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const tiles = ids.map((id) => byId.get(id)).filter((b): b is BlockDto => !!b);

  // 끄는 동안에는 화면이 같이 스크롤되지 않게 막는다.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (dragging.current) e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [ref]);

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  const onPointerDown = (e: ReactPointerEvent, id: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    cancelPress();
    moved.current = false;
    press.current = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        press.current = null;
        setOrder(ids);
        setDragId(id);
        navigator.vibrate?.(10);
      }, 450),
    };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8) cancelPress();
    if (!dragId || !order) return;
    const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-tile]')?.dataset.tile;
    if (!target || target === dragId) return;
    const next = order.filter((x) => x !== dragId);
    next.splice(order.indexOf(target), 0, dragId);
    moved.current = true;
    setOrder(next);
  };

  const finish = async () => {
    cancelPress();
    if (!dragId) return;
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 350);
    setDragId(null);
    if (!moved.current || !order) return setOrder(null);
    const saved = order.map((id, i) => ({ id, layout_sm: { order: i } }));
    patchBoard((list) => list.map((b) => ({ ...b, layout_sm: saved.find((s) => s.id === b.id)?.layout_sm ?? b.layout_sm })));
    setOrder(null);
    try {
      await api.put('/boards/current/layout', { blocks: saved });
    } catch (err) {
      useApp.getState().toast(errorMessage(err), 'error');
      void refresh('board');
    }
  };

  return (
    <div ref={ref} className="h-full" onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish}>
      <div className="flex flex-col gap-2.5">
        {tiles.map((b) => (
          <section
            key={b.id}
            data-tile={b.id}
            data-block={b.id}
            data-memo={paintOf(b).memo}
            data-dark={paintOf(b).dark ? '' : undefined}
            style={paintOf(b).style as CSSProperties | undefined}
            className={`flex min-w-0 flex-col overflow-hidden rounded-xl border text-ink transition ${paintOf(b).paper ? 'memo-paper' : 'bg-card'} ${dragId === b.id ? 'scale-[1.02] border-accent! shadow-lg ring-2 ring-accent/25' : ''} ${lit.includes(b.id) ? 'flash-ring border-accent!' : ''}`}
          >
            <div
              role="button"
              tabIndex={0}
              onPointerDown={(e) => onPointerDown(e, b.id)}
              onClick={() => !suppressClick.current && open({ kind: 'block', blockId: b.id })}
              onKeyDown={(e) => e.key === 'Enter' && open({ kind: 'block', blockId: b.id })}
              // 길게 눌러 끄는 머리줄만 글자 고르기·길게 누름 메뉴를 막는다(바로 더하기 칸은 그대로 — 제미나이 재검토)
              onContextMenu={(e) => e.preventDefault()}
              style={{ WebkitTouchCallout: 'none' }}
              className={`flex h-12 shrink-0 items-center gap-2 px-3 select-none ${b.type === 'memo' ? 'memo-bar' : 'border-b border-rule'}`}
            >
              <Icon name={BLOCK_ICON[b.type]} size={20} className={b.pinned ? 'text-accent' : 'text-sub'} />
              <span data-title-color={titlePaint(b.config.title_color).attr} style={titlePaint(b.config.title_color).style} className="min-w-0 flex-1 truncate text-base font-bold">
                {b.title}
              </span>
              <BlockCount block={b} />
              <Icon name="next" size={18} className="shrink-0 text-sub" />
            </div>
            {isCollapsed(b.config) ? null : b.type === 'tasks' ? (
              <PhoneTasks block={b} />
            ) : b.type === 'menu' ? (
              <MenuBlockBody />
            ) : b.type === 'links' ? (
              <LinksBody block={b} />
            ) : (
              <TileLines block={b} max={4} big />
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

/**
 * AI 입력줄 위의 빠른 업무 3개(2026-11-28 UX 토론 C). 빈칸 앞에서 할 말을 고민하지 않게, 필요한 자료부터 받는다.
 * AI 열쇠가 없으면 먼저 열쇠 넣는 곳으로 안내한다(토론 I 의 단서).
 */
function QuickTasks({ onFiles, onText }: { onFiles: (files: File[], prompt?: string) => void; onText: (text: string) => void }) {
  const { data: settings } = useSettings();
  const open = useApp((s) => s.open);
  const toast = useApp((s) => s.toast);
  // 처음 안내에서 고른 첫 업무를 이어 받는다(2026-11-28 세 모델 토론 6번)
  const firstTask = useApp((s) => s.firstTask);
  useEffect(() => {
    if (!firstTask) return;
    useApp.getState().setFirstTask(null);
    if (firstTask.files?.length) onFiles(firstTask.files, firstTask.prompt);
    else if (firstTask.text) onText(firstTask.text);
  }, [firstTask, onFiles, onText]);
  const notice = useRef<HTMLInputElement>(null);
  const edit = useRef<HTMLInputElement>(null);
  const ready = () => {
    if (settings && settings.api_keys.length === 0) {
      toast('AI 열쇠를 먼저 넣어 주세요 — 설정 → 일반에서 넣습니다', 'error');
      open({ kind: 'settings', tab: 'general' });
      return false;
    }
    return true;
  };
  const chip = 'flex h-8 shrink-0 items-center gap-1.5 rounded-full border bg-card px-3 text-sm whitespace-nowrap shadow-sm transition hover:border-accent hover:text-accent';
  const kind = useApp((s) => s.boardKind);
  // 수업 보드는 수업 중에 바로 쓰는 것만(2026-11-28 두 보드) — 말을 채워 주고, 주제만 적어 보내면 된다
  if (kind === 'class')
    return (
      <div className="mb-1.5 flex items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]" aria-label="빠른 수업">
        <button
          type="button"
          className={chip}
          onClick={() => ready() && onText('퀴즈 5문제 만들어 줘 — 주제: ')}
          title="주제를 적으면 객관식 퀴즈를 만들고, [퀴즈 시작]을 누르면 학생 주소가 크게 열립니다"
        >
          <Icon name="check" size={16} className="text-accent" />
          퀴즈 만들기
        </button>
        <button type="button" className={chip} onClick={() => ready() && onText('O·X 퀴즈 5문제 만들어 줘 — 주제: ')} title="O·X 로 빨리 확인하는 퀴즈">
          <Icon name="check" size={16} className="text-accent" />
          O·X 퀴즈
        </button>
        <button
          type="button"
          className={chip}
          onClick={() => ready() && onText('수업자료 만들어 줘 — 과목·학년·주제: ')}
          title="자료를 첨부하거나 주제만 말하면 HTML 수업자료를 만들어 띄웁니다(끌어서 맞히기 같은 움직이는 활동도)"
        >
          <Icon name="image" size={16} className="text-accent" />
          수업자료 만들기
        </button>
        <button type="button" className={chip} onClick={() => useApp.getState().open({ kind: 'lessons' })} title="만든 수업자료를 단원·차시별로">
          <Icon name="archive" size={16} className="text-accent" />
          수업 보관함
        </button>
        <button type="button" className={chip} onClick={() => useApp.getState().open({ kind: 'refs' })} title="수업 보드에 끌어다 놓은 교과서·활동지·사진 — 자동 분류">
          <Icon name="clip" size={16} className="text-accent" />
          자료실
        </button>
        <button type="button" className={chip} onClick={() => useApp.getState().open({ kind: 'students' })} title="퀴즈에 이 이름으로만 들어오게 — 결과가 학생마다 쌓여요">
          <Icon name="tasks" size={16} className="text-accent" />
          학생 명단
        </button>
        <button type="button" className={chip} onClick={() => ready() && onText('방금 낸 퀴즈 결과를 정리해 줘')} title="마감한 퀴즈의 많이 틀린 문항·오답·다시 설명할 점">
          <Icon name="sparkle" size={16} className="text-accent" />
          결과 정리
        </button>
      </div>
    );
  return (
    <div className="mb-1.5 flex items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]" aria-label="빠른 업무">
      <button type="button" className={chip} onClick={() => ready() && notice.current?.click()} title="가정통신문 사진·PDF·한글 파일을 고르면 날짜를 찾아 일정·할 일로 넣습니다">
        <Icon name="calendar" size={16} className="text-accent" />
        통신문 → 일정
      </button>
      <button type="button" className={chip} onClick={() => ready() && edit.current?.click()} title="엑셀·한글(hwpx) 파일을 고르고 고칠 내용을 적으면 고친 파일을 만들어 줍니다">
        <Icon name="edit" size={16} className="text-accent" />
        파일 고치기
      </button>
      <button type="button" className={chip} onClick={() => ready() && onText('구글 설문 만들어 줘 — 주제: ')} title="주제와 문항을 적으면 구글 설문과 응답 표를 만들어 줍니다">
        <Icon name="sheet" size={16} className="text-accent" />
        설문 만들기
      </button>
      <button type="button" className={chip} onClick={() => useApp.getState().open({ kind: 'refs' })} title="보드에 끌어다 놓은 계획서·보고서·양식·공문 자료 — 자동 분류, AI 가 찾아 읽고 문서 작업">
        <Icon name="clip" size={16} className="text-accent" />
        자료실
      </button>
      <input
        ref={notice}
        type="file"
        accept="image/*,.pdf,.hwp,.hwpx,.docx"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files, NOTICE_PROMPT);
        }}
      />
      <input
        ref={edit}
        type="file"
        accept=".xlsx,.hwpx"
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) {
            onFiles(files); // 할 말 없이 붙여 두면 AI 창이 고칠 내용을 기다린다
            toast('무엇을 고칠지 적어 보내세요');
          }
        }}
      />
    </div>
  );
}

/** 아래 가운데의 AI 입력줄(ONE-2). 입력하면 AI 창이 열린다. Ctrl/Cmd + K로 바로 입력한다. */
function AiBar() {
  const phone = useIsPhone();
  const openAi = useApp((s) => s.openAi);
  const selected = useApp((s) => s.selected.length);
  const clearSelected = useApp((s) => s.clearSelected);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // 파일·이미지를 고르거나 붙여넣으면 AI 창으로 넘긴다. 쓴 말이 있으면 함께 보내고, 없으면 붙여 둔 채 할 말을 기다린다.
  const sendImages = async (all: File[], prompt?: string) => {
    if (all.length === 0) return;
    // 못 읽는 파일(옛 한글 HWP 등)은 빼고 알려 주고, 읽은 것만 넘긴다.
    const { images: pics, others: allOthers } = splitFiles(all);
    // 큰 파일(교과서 PDF 등)은 자료실로 — AI 가 필요한 쪽만 찾아 읽는다(2026-11-30)
    const big = allOthers.filter((f) => f.size > TOO_BIG_TO_ATTACH);
    const others = allOthers.filter((f) => f.size <= TOO_BIG_TO_ATTACH);
    const refNote = big.length ? await bigFilesToRefs(big) : '';
    const [images, files] = await Promise.all([Promise.allSettled(pics.slice(0, MAX_IMAGES).map(shrinkImage)), Promise.allSettled(others.slice(0, MAX_FILES).map(readAttachedFile))]);
    const okImages = images.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const okFiles = files.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    for (const r of [...images, ...files]) if (r.status === 'rejected') useApp.getState().toast(errorMessage(r.reason), 'error');
    if (okImages.length + okFiles.length === 0 && !refNote) return;
    openAi(refNote + (prompt ?? text.trim()) || undefined, undefined, okImages, okFiles);
    setText('');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const s = useApp.getState();
        if (s.panels.length === 0 && !s.aiOpen) input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submit = () => {
    openAi(text.trim() || undefined);
    setText('');
  };

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <QuickTasks
        onFiles={(files, prompt) => void sendImages(files, prompt)}
        onText={(t) => {
          setText(t);
          setTimeout(() => {
            input.current?.focus();
            input.current?.setSelectionRange(t.length, t.length);
          }, 0);
        }}
      />
      <form
        className="mx-auto flex h-[52px] w-full max-w-[720px] items-center gap-2 rounded-[26px] border border-field bg-card pr-1.5 pl-4 shadow-lg focus-within:border-accent"
        // 입력창에 놓은 파일은 이 대화에만 붙인다(자료실로 가지 않음 — refs.tsx 는 막힌 끌어 놓기를 건너뛴다)
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          const dropped = filesFrom(e.dataTransfer);
          if (dropped.length === 0) return;
          e.preventDefault();
          void sendImages(dropped);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Icon name="sparkle" className="text-accent" />
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = filesFrom(e.clipboardData);
            if (pasted.length > 0) {
              e.preventDefault();
              void sendImages(pasted);
              return;
            }
            // 구글 문서·시트 링크만 붙여 넣으면 첨부(링크)로 AI 창에 넘긴다
            const found = googleLinksOnly(e.clipboardData.getData('text'));
            if (found.length === 0) return;
            e.preventDefault();
            openAi(text.trim() || undefined, undefined, [], [], found);
            setText('');
          }}
          placeholder="무엇을 도와드릴까요?"
          aria-label="AI에게 요청"
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button
          type="button"
          aria-label="파일·이미지 첨부"
          title="파일·이미지 첨부(PDF·한글·워드·엑셀·사진)"
          onClick={() => fileInput.current?.click()}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-sub hover:bg-tint hover:text-accent"
        >
          <Icon name="clip" size={20} />
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={FILE_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void sendImages(files);
          }}
        />
        {selected > 0 && (
          <button
            type="button"
            onClick={clearSelected}
            title="AI 에 알려 줄 블록 비우기(보내면 저절로 비워집니다)"
            className="flex shrink-0 items-center gap-1 rounded-md bg-tint px-2 py-1 text-xs font-medium whitespace-nowrap text-accent hover:bg-accent hover:text-white"
          >
            블록 {selected}개 <Icon name="close" size={12} />
          </button>
        )}
        {/* 휴대폰은 입력칸을 넓게 — 비용은 설정에서(2026-11-29) */}
        {!phone && <CostChip />}
        {!phone && <kbd className="shrink-0 rounded-md bg-tag px-2 py-1 font-sans text-xs whitespace-nowrap text-tagink">Ctrl K</kbd>}
        {/* 음성 입력(2026-11-29) — 알아들은 글은 입력줄에만, 보내기는 확인 뒤 */}
        <VoiceButton base={() => text} onText={setText} />
        <button type="submit" aria-label="보내기" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-white hover:brightness-110">
          <Icon name="send" size={18} />
        </button>
      </form>
    </div>
  );
}

export function Board() {
  const phone = useIsPhone();
  const { data: board, isLoading, error } = useBoard();
  const open = useApp((s) => s.open);
  const aiOpen = useApp((s) => s.aiOpen);
  const aiLayout = useApp((s) => s.aiLayout);
  const setEditMode = useApp((s) => s.setEditMode);
  const sidePanel = !phone && aiOpen && aiLayout === 'panel';

  // 휴대폰은 보기 모드가 기본이다(MOB-2).
  useEffect(() => {
    if (phone) setEditMode(false);
  }, [phone, setEditMode]);

  const blocks = board?.blocks ?? [];
  return (
    <div data-board-bg={boardBg(board?.theme?.bg)} className="flex h-dvh flex-col" style={{ paddingRight: sidePanel ? AI_PANEL_WIDTH : 0 }}>
      <TopBar />
      <RefDropZone />
      {board && blocks.length > 0 && <TodayBar blocks={blocks} />}
      <main className={`min-h-0 flex-1 overflow-x-hidden overflow-y-auto ${phone ? 'p-2' : 'p-2.5'}`}>
        {error ? (
          <Empty>{errorMessage(error)}</Empty>
        ) : !board ? (
          <Empty>{isLoading ? '보드를 불러오는 중입니다' : ''}</Empty>
        ) : blocks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <p className="text-sm text-sub">보드가 비어 있습니다</p>
            <Button icon="plus" tone="primary" onClick={() => open({ kind: 'add-block' })}>
              블록 추가
            </Button>
          </div>
        ) : phone ? (
          <PhoneBoard blocks={blocks} />
        ) : (
          <DesktopBoard blocks={blocks} />
        )}
      </main>
      {/* AI 창이 열려 있어도 자리는 그대로 둔다. 보드 높이가 달라져 블록이 출렁이지 않게 한다. */}
      <div className={`shrink-0 ${phone ? 'px-3 pt-1 pb-[max(12px,env(safe-area-inset-bottom))]' : 'px-4 pt-0.5 pb-2.5'} ${aiOpen ? 'invisible' : ''}`}>
        <AiBar />
      </div>
    </div>
  );
}
