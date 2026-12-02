/** 时间轴导航派生纯函数（R10-NAV，v0.3.0）。
 *
 * 全部复用 `frame-anchor.ts` 的半开区间判定（`findShotAtFrame` / `findAct`），
 * 不重复实现区间比较。无 DOM 依赖，可单测。
 *
 * 边界口径（实现设计 §4.6）：`prev*Target` 在当前帧不落在任何区间时，
 * 回到「`start` 小于当前帧的最后一个区间起点」。
 */

import {
  findAct,
  findShotAtFrame,
  type Act,
  type Shot,
  type Timeline,
} from './frame-anchor.ts';

export type ActView = {
  actId: number;
  start: number;
  durationInFrames: number;
  label: string;
  isFallbackLabel: boolean;
};

export type ShotView = {
  shotId: string;
  start: number;
  durationInFrames: number;
  actId: number | null;
  label: string;
  isFallbackLabel: boolean;
};

/** 幕显示名：`label`（trim 后非空）优先，否则「第 N 幕」。 */
export function actLabel(act: Act): string {
  const label = typeof act.label === 'string' ? act.label.trim() : '';
  return label.length > 0 ? label : `第 ${act.actId} 幕`;
}

/** 镜头显示名：`label`（trim 后非空）优先，否则 `shotId`。 */
export function shotLabel(shot: Shot): string {
  const label = typeof shot.label === 'string' ? shot.label.trim() : '';
  return label.length > 0 ? label : shot.shotId;
}

function hasDisplayLabel(label: unknown): boolean {
  return typeof label === 'string' && label.trim().length > 0;
}

export function actView(act: Act): ActView {
  return {
    actId: act.actId,
    start: act.start,
    durationInFrames: act.durationInFrames,
    label: actLabel(act),
    isFallbackLabel: !hasDisplayLabel(act.label),
  };
}

export function shotView(shot: Shot): ShotView {
  return {
    shotId: shot.shotId,
    start: shot.start,
    durationInFrames: shot.durationInFrames,
    actId: shot.actId,
    label: shotLabel(shot),
    isFallbackLabel: !hasDisplayLabel(shot.label),
  };
}

/** 当前帧所在镜头；无表或落在空隙返回 null。 */
export function shotAtFrame(table: Timeline | null, frame: number): Shot | null {
  if (!table) return null;
  return findShotAtFrame(table.shots, frame);
}

/** 当前帧所在幕；无表或落在幕外返回 null。 */
export function actAtFrame(table: Timeline | null, frame: number): Act | null {
  if (!table) return null;
  for (const act of table.acts) {
    if (frame >= act.start && frame < act.start + act.durationInFrames) return act;
  }
  return null;
}

/** 镜头所属幕；未分幕或空镜头返回 null。 */
export function actOfShot(table: Timeline | null, shot: Shot | null): Act | null {
  if (!table || !shot) return null;
  return findAct(table.acts, shot.actId);
}

function sortedByStart<T extends {start: number}>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.start - b.start);
}

function prevTarget(items: readonly {start: number; durationInFrames: number}[], frame: number): number | null {
  if (items.length === 0) return null;
  const sorted = sortedByStart(items);
  const current = sorted.find((i) => frame >= i.start && frame < i.start + i.durationInFrames);
  if (current) {
    if (frame > current.start) return current.start;
  }
  let best: number | null = null;
  for (const item of sorted) {
    if (item.start < frame) best = item.start;
    else break;
  }
  return best;
}

function nextTarget(items: readonly {start: number; durationInFrames: number}[], frame: number): number | null {
  if (items.length === 0) return null;
  const sorted = sortedByStart(items);
  const currentIndex = sorted.findIndex(
    (i) => frame >= i.start && frame < i.start + i.durationInFrames,
  );
  if (currentIndex >= 0) return sorted[currentIndex + 1]?.start ?? null;
  for (const item of sorted) {
    if (item.start > frame) return item.start;
  }
  return null;
}

export function prevActTarget(table: Timeline | null, frame: number): number | null {
  if (!table) return null;
  return prevTarget(table.acts, frame);
}

export function nextActTarget(table: Timeline | null, frame: number): number | null {
  if (!table) return null;
  return nextTarget(table.acts, frame);
}

export function prevShotTarget(table: Timeline | null, frame: number): number | null {
  if (!table) return null;
  return prevTarget(table.shots, frame);
}

export function nextShotTarget(table: Timeline | null, frame: number): number | null {
  if (!table) return null;
  return nextTarget(table.shots, frame);
}

/**
 * 按幕分组镜头。
 *
 * - 按 `acts` 的 `start` 升序逐幕输出，**空幕仍然输出**；
 * - `actId === null` 的镜头汇总为末尾一个 `act: null` 组（仅当非空）；
 * - `acts` 为空时只输出「未分幕」组（若非空）。
 */
export function groupShotsByAct(table: Timeline): Array<{act: Act | null; shots: Shot[]}> {
  const acts = sortedByStart(table.acts);
  const groups: Array<{act: Act | null; shots: Shot[]}> = acts.map((act) => ({
    act,
    shots: table.shots.filter((shot) => shot.actId === act.actId),
  }));
  const unassigned = table.shots.filter((shot) => shot.actId === null);
  if (unassigned.length > 0) groups.push({act: null, shots: unassigned});
  return groups;
}
