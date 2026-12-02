/** 合成画幅的共享纯函数（R9-ASPECT，v0.3.0）。
 *
 * 唯一防线是「尺寸合法性」：`width` / `height` 必须是**正的整数有限数**
 * （与 Remotion `validateDimension` 的判定顺序对齐：缺失 → 非有限 → 非整数 → 非正）。
 * 画幅比例本身不再参与可选性判定。
 *
 * 本模块不依赖 DOM，前端与服务端共用，避免三份默认挑选实现漂移。
 */

import type {CompositionInfo} from './types.ts';

export type SizeVerdict =
  | {ok: true}
  | {ok: false; reason: 'missing' | 'not-finite' | 'not-integer' | 'non-positive'};

/** 合法尺寸：正的整数有限数（不做字符串隐式转换）。 */
export function isValidCompositionSize(width: unknown, height: unknown): boolean {
  return sizeVerdict(width, height).ok;
}

/**
 * 尺寸判定。判定顺序与 Remotion 的报错顺序一致，
 * 保证「为什么非法」与真实渲染失败原因一致。
 */
export function sizeVerdict(width: unknown, height: unknown): SizeVerdict {
  for (const value of [width, height]) {
    if (typeof value !== 'number') return {ok: false, reason: 'missing'};
    if (!Number.isFinite(value)) return {ok: false, reason: 'not-finite'};
    if (!Number.isInteger(value)) return {ok: false, reason: 'not-integer'};
    if (value <= 0) return {ok: false, reason: 'non-positive'};
  }
  return {ok: true};
}

export type CompositionOptionState = {
  disabled: boolean;
  reason: 'missing' | 'not-finite' | 'not-integer' | 'non-positive' | null;
  suffix: string;
};

const REASON_TEXT: Record<Exclude<CompositionOptionState['reason'], null>, string> = {
  missing: '缺失',
  'not-finite': '非有限数',
  'not-integer': '非整数',
  'non-positive': '必须为正',
};

/** `<select>` 的 `<option>` 与导航目录项共用同一份禁用判定。 */
export function compositionOptionState(comp: {width: unknown; height: unknown}): CompositionOptionState {
  const verdict = sizeVerdict(comp.width, comp.height);
  if (verdict.ok) return {disabled: false, reason: null, suffix: ''};
  return {
    disabled: true,
    reason: verdict.reason,
    suffix: `（尺寸非法：${REASON_TEXT[verdict.reason]}）`,
  };
}

type SizeLike = {id: string; width: unknown; height: unknown};

/**
 * 默认合成挑选（前端与服务端唯一实现）。
 *
 * 1. 先剔除非法尺寸；
 * 2. 优先非 `Scene-` 开头（主合成）；
 * 3. 同优先级内 `-16x9` 后缀只作次序提示，不是过滤条件；
 * 4. 都没有则取候选第一项（保持声明顺序）。
 */
export function pickDefaultComposition<T extends SizeLike>(list: readonly T[]): T | null {
  const pool = list.filter((c) => isValidCompositionSize(c.width, c.height));
  if (pool.length === 0) return null;
  const primary = pool.filter((c) => !/^Scene-/.test(c.id));
  const candidates = primary.length > 0 ? primary : pool;
  return candidates.find((c) => /-16x9$/.test(c.id)) ?? candidates[0] ?? null;
}

const KNOWN_ASPECTS = [
  {w: 16, h: 9},
  {w: 9, h: 16},
  {w: 4, h: 3},
  {w: 3, h: 4},
  {w: 1, h: 1},
  {w: 21, h: 9},
  {w: 2, h: 1},
  {w: 5, h: 4},
  {w: 4, h: 5},
];

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/**
 * 画幅徽章：紧凑比例标签。
 *
 * 1. 非法尺寸 → `—`；
 * 2. 宽高均为整数且约分后两项都 ≤ 40 → `a:b`；
 * 3. 否则按比值匹配已知比例，相对误差 ≤ 2% → 该比例；
 * 4. 否则 `x.xx:1`。
 */
export function aspectBadge(width: unknown, height: unknown): string {
  if (typeof width !== 'number' || typeof height !== 'number') return '—';
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '—';

  if (Number.isInteger(width) && Number.isInteger(height)) {
    const g = gcd(width, height);
    const a = width / g;
    const b = height / g;
    if (a <= 40 && b <= 40) return `${a}:${b}`;
  }

  const ratio = width / height;
  let best: {w: number; h: number; error: number} | null = null;
  for (const known of KNOWN_ASPECTS) {
    const value = known.w / known.h;
    const error = Math.abs(value - ratio) / ratio;
    if (!best || error < best.error) best = {...known, error};
  }
  if (best && best.error <= 0.02) return `${best.w}:${best.h}`;
  return `${ratio.toFixed(2)}:1`;
}

/** 底部参数摘要：`宽×高 · 比例 · fps · 时长（帧数）`。 */
export function formatCompositionSummary(comp: {
  width: unknown;
  height: unknown;
  fps: number;
  durationInFrames: number;
}): string {
  const verdict = sizeVerdict(comp.width, comp.height);
  if (!verdict.ok) return '尺寸非法';
  const width = comp.width as number;
  const height = comp.height as number;
  const parts = [`${width}×${height}`, aspectBadge(width, height), `${comp.fps}fps`];
  if (Number.isFinite(comp.fps) && comp.fps > 0) {
    const seconds = (comp.durationInFrames / comp.fps).toFixed(1);
    parts.push(`${seconds}s（${comp.durationInFrames}f）`);
  }
  return parts.join(' · ');
}

/** 线协议用：把已判定合法的画幅收窄成 `CompositionInfo`。 */
export function toCompositionInfo(comp: {
  id: string;
  width: unknown;
  height: unknown;
  fps: number;
  durationInFrames: number;
  folderName: string | null;
  defaultProps?: Record<string, unknown>;
}): CompositionInfo | null {
  if (!isValidCompositionSize(comp.width, comp.height)) return null;
  return {
    id: comp.id,
    width: comp.width as number,
    height: comp.height as number,
    fps: comp.fps,
    durationInFrames: comp.durationInFrames,
    folderName: comp.folderName,
    ...(comp.defaultProps ? {defaultProps: comp.defaultProps} : {}),
  };
}
