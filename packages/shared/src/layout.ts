import type { GridPos } from './types';

export type PlaceHint = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export const PLACE_HINTS: PlaceHint[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
/** 가로 칸 수. 12칸이던 것을 2026-11-26 에 24칸으로 나눠 크기를 절반 칸 단위로 정할 수 있게 했다(마이그레이션 003). */
export const GRID_COLS = 24;
/** 블록 하나가 가질 수 있는 가장 큰 세로 칸 수. */
export const GRID_MAX_H = 80;

export const overlaps = (a: GridPos, b: GridPos) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * 원하는 자리(want)가 비어 있으면 그대로, 다른 블록과 겹치면 가장 가까운 빈 자리로.
 * 이미 놓인 블록은 절대 옮기지 않는다 — 블록끼리 서로 밀지 않게(2026-11-30 선생님 "서로 간섭되지 않게, 자동 고정").
 */
export function nearestFree(existing: GridPos[], want: GridPos): GridPos {
  const w = Math.min(Math.max(1, want.w), GRID_COLS);
  const h = Math.min(Math.max(1, want.h), GRID_MAX_H);
  const start = { x: Math.max(0, Math.min(want.x, GRID_COLS - w)), y: Math.max(0, want.y), w, h };
  if (!existing.some((p) => overlaps(start, p))) return start;
  const bottom = existing.reduce((m, p) => Math.max(m, p.y + p.h), 0);
  let best: GridPos = { x: start.x, y: Math.max(bottom, start.y), w, h };
  let bestCost = Math.abs(best.y - start.y);
  for (let y = 0; y <= bottom; y++) {
    for (let x = 0; x + w <= GRID_COLS; x++) {
      const cost = Math.abs(x - start.x) + Math.abs(y - start.y);
      if (cost >= bestCost) continue;
      const c = { x, y, w, h };
      if (!existing.some((p) => overlaps(c, p))) {
        best = c;
        bestCost = cost;
      }
    }
  }
  return best;
}

/**
 * 새 블록 자리를 정한다. 힌트가 없으면 위에서부터 처음 비는 칸에 놓고,
 * 힌트가 있으면 그 모서리에서 가장 가까운 빈 자리에 놓는다(이미 놓인 블록은 밀지 않는다).
 */
export function placeBlock(existing: GridPos[], size: { w: number; h: number }, hint?: PlaceHint | null): GridPos {
  const w = Math.min(Math.max(1, size.w), GRID_COLS);
  const h = Math.min(Math.max(1, size.h), GRID_MAX_H);
  const bottom = existing.reduce((m, p) => Math.max(m, p.y + p.h), 0);
  if (hint) {
    const x = hint.endsWith('right') ? GRID_COLS - w : 0;
    const y = hint.startsWith('top') ? 0 : bottom;
    return nearestFree(existing, { x, y, w, h });
  }
  for (let y = 0; y <= bottom; y++) {
    for (let x = 0; x + w <= GRID_COLS; x++) {
      const candidate = { x, y, w, h };
      if (!existing.some((p) => overlaps(candidate, p))) return candidate;
    }
  }
  return { x: 0, y: bottom, w, h };
}

/** 휴대폰 순서: 따로 저장한 순서가 있으면 그것을, 없으면 데스크톱 배치의 위→아래, 왼→오른 순서를 따른다(MOB-1). */
export function mobileOrder<T extends { layout_lg: GridPos; layout_sm: { order: number } | null }>(blocks: T[]): T[] {
  const custom = blocks.every((b) => b.layout_sm !== null);
  return [...blocks].sort((a, b) => (custom ? a.layout_sm!.order - b.layout_sm!.order : a.layout_lg.y - b.layout_lg.y || a.layout_lg.x - b.layout_lg.x));
}
