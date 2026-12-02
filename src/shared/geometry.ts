/** 坐标与 CSS 路径：纯函数，无 DOM 全局依赖。
 *
 * 组合坐标 = 合成逻辑坐标系（如 2560×1440），与浏览器窗口大小无关（R4）。
 * 所有函数都以普通对象接收几何量，因此可在 `node --test` 中直接验证（COORD / CSSPATH）。
 */

import type {Box} from './types.ts';

export type Point = {x: number; y: number};
export type Size = {width: number; height: number};
/** 与 DOMRect 结构兼容：left/top/width/height。 */
export type Rect = {left: number; top: number; width: number; height: number};

/** 结构化元素接口：真实 DOM 元素天然满足（children 只含元素节点，不含文本节点）。 */
export type ElementLike = {
  tagName: string;
  parentElement: ElementLike | null;
  children: ArrayLike<ElementLike>;
};

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * 视口 → 组合坐标。
 *
 * - 先减 stage 偏移，再按比例缩放；不取整（COORD-07 要求浮点）。
 * - 结果 clamp 到 `[0, comp.width] × [0, comp.height]`（COORD-05 的稳定策略）。
 * - stage 或 comp 的某一轴尺寸 <= 0 时，该轴返回 0（避免除零得到 Infinity）。
 */
export function viewportToComposition(
  clientX: number,
  clientY: number,
  stage: Rect,
  comp: Size,
): Point {
  const x =
    stage.width > 0 && comp.width > 0
      ? ((clientX - stage.left) * comp.width) / stage.width
      : 0;
  const y =
    stage.height > 0 && comp.height > 0
      ? ((clientY - stage.top) * comp.height) / stage.height
      : 0;
  return {
    x: clamp(x, 0, comp.width),
    y: clamp(y, 0, comp.height),
  };
}

/**
 * 组合坐标 → 视口坐标。不取整、不 clamp（反向换算用于绘制覆盖层）。
 */
export function compositionToViewport(
  x: number,
  y: number,
  stage: Rect,
  comp: Size,
): Point {
  const sx = comp.width > 0 ? stage.width / comp.width : 0;
  const sy = comp.height > 0 ? stage.height / comp.height : 0;
  return {
    x: stage.left + x * sx,
    y: stage.top + y * sy,
  };
}

/**
 * 元素视口包围盒 → 组合包围盒。逐项 `Math.round`（Q11）。
 * x/y 相对 stage 左上角，因此需要先减 stage 偏移。
 */
export function rectToCompositionBox(rect: Rect, stage: Rect, comp: Size): Box {
  const sx = stage.width > 0 && comp.width > 0 ? comp.width / stage.width : 0;
  const sy = stage.height > 0 && comp.height > 0 ? comp.height / stage.height : 0;
  return {
    x: Math.round((rect.left - stage.left) * sx),
    y: Math.round((rect.top - stage.top) * sy),
    width: Math.round(rect.width * sx),
    height: Math.round(rect.height * sy),
  };
}

/** 包围盒面积。仅用于比值判定（80% 阈值），单位无关。 */
export function bboxArea(rect: {width: number; height: number}): number {
  const w = rect.width > 0 ? rect.width : 0;
  const h = rect.height > 0 ? rect.height : 0;
  return w * h;
}

/**
 * 从 root（不含）到 el（含）的 `tag:nth-child(n)` 路径，以 `' > '` 连接。
 *
 * - `el === root` → `''`
 * - `root === null` → 一直上溯到无父节点的顶层（含顶层）
 * - root 不是祖先 → 忽略 root，仍返回上溯到顶层的路径
 * - tagName 一律小写；`nth-child` 为**兄弟元素索引**（只数元素节点，文本节点不占位）
 */
export function cssPathFrom(el: ElementLike, root: ElementLike | null): string {
  const segments: string[] = [];
  let node: ElementLike | null = el;
  while (node && node !== root) {
    const parent: ElementLike | null = node.parentElement;
    const index = parent ? elementIndexOf(parent, node) : 0;
    segments.push(`${node.tagName.toLowerCase()}:nth-child(${index + 1})`);
    node = parent;
  }
  return segments.reverse().join(' > ');
}

function elementIndexOf(parent: ElementLike, child: ElementLike): number {
  const children = parent.children;
  for (let i = 0; i < children.length; i++) {
    if (children[i] === child) return i;
  }
  // 结构上不可能是 parent 的子节点；按末位处理，保证路径仍可构造。
  return children.length - 1;
}
