/** 元素命中与指纹（R3 核心）。只在浏览器侧运行，可依赖 DOM。
 *
 * 判定链参考 Remocn/remocn-studio 的 picker（MIT，重写实现）：
 *   1. 剔除工作台自身 UI 与舞台外元素
 *   2. 文本命中（Range.getClientRects + 0.35em 词间隙容差）→ 归并到最近的 <text>
 *   3. paints()：真正画了东西的节点
 *   4. 排除铺满画面（>80%）与有效不透明度 < 0.05 的节点
 *   5. 取**最小**可见元素，再向上穿过纯 inline 包装
 */

import type {Box, ElementFingerprint, SourceLocation} from '../shared/types.ts';
import {
  cssPathFrom,
  rectToCompositionBox,
  bboxArea,
  type Rect,
  type Size,
} from '../shared/geometry.ts';

export type PickContext = {
  /** 舞台内容框（`stage__frame`）的视口矩形。 */
  stageRect: Rect;
  /** 合成逻辑尺寸。 */
  comp: Size;
  /** 舞台根元素（cssPath 的起点，不含自身）。 */
  stageRoot: Element;
  /** 工作台自己的覆盖层/面板；命中时先剔除。 */
  isOwnChrome: (el: Element) => boolean;
  /** 源码定位（由调用方注入，避免本模块依赖 Remotion 内部 API）。 */
  locateSource?: (el: Element) => SourceLocation | null;
};

export type PickResult =
  | {ok: true; el: Element; fingerprint: ElementFingerprint}
  | {ok: false; reason: 'no-element' | 'only-background' | 'outside-stage'};

const FILLS_FRAME_RATIO = 0.8;
const MIN_OPACITY = 0.05;
const WORD_GAP_EM = 0.35;

/**
 * 文本词间隙容差（屏幕像素）：`0.35 × 渲染字号`，即 `0.35 × 逻辑字号 × 舞台缩放比`。
 *
 * 与 `Range.getClientRects()` 的屏幕坐标同阶，因此容差在任何画幅、任何窗口尺寸下
 * 都保持同一视觉宽度（R9-ASPECT-03）。非法输入一律返回 `0`（宁可不命中词缝，
 * 也不误命中远处文字），且不产生 `-0`。
 */
export function wordGapPadPx(fontSizePx: number, scale: number): number {
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) return 0;
  if (!Number.isFinite(scale) || scale <= 0) return 0;
  return WORD_GAP_EM * fontSizePx * scale;
}

export function pickAt(clientX: number, clientY: number, ctx: PickContext): PickResult {
  if (!containsPoint(ctx.stageRect, clientX, clientY)) {
    return {ok: false, reason: 'outside-stage'};
  }

  const rawStack = (document.elementsFromPoint(clientX, clientY) as Element[]).filter(
    (el) => !ctx.isOwnChrome(el) && isInsideStage(el, ctx.stageRoot),
  );
  if (rawStack.length === 0) return {ok: false, reason: 'no-element'};

  // 先剔除近乎全透明的节点：不可见元素既不该被点中，也不该参与文本命中。
  const stack = rawStack.filter(
    (el) => effectiveOpacity(el, ctx.stageRoot) >= MIN_OPACITY,
  );
  if (stack.length === 0) return {ok: false, reason: 'no-element'};

  // 1) 词间隙：先做文本命中，避免点字缝穿透到背后元素（R3-PICK-12 / Q9）。
  const textEl = findNearText(stack, clientX, clientY, ctx.stageRoot, ctx);
  if (textEl) {
    const el = climbToTextRoot(textEl);
    return {ok: true, el, fingerprint: buildFingerprint(el, ctx)};
  }

  // 2) 只保留真正画了东西的节点。
  const painters = stack.filter(paints);
  if (painters.length === 0) return {ok: false, reason: 'no-element'};

  // 3) 排除铺满画面的背景（透明度已在上面处理）。
  const usable = painters.filter((el) => !fillsFrame(el, ctx));
  if (usable.length === 0) return {ok: false, reason: 'only-background'};

  // 4) 取最小（不是栈顶），再向上归并纯 inline 包装。
  const smallest = usable.reduce((best, el) =>
    bboxArea(el.getBoundingClientRect()) < bboxArea(best.getBoundingClientRect()) ? el : best,
  );
  const el = climb(smallest, ctx.stageRoot);
  return {ok: true, el, fingerprint: buildFingerprint(el, ctx)};
}

export function buildFingerprint(el: Element, ctx: PickContext): ElementFingerprint {
  const rect = el.getBoundingClientRect();
  return {
    tagName: el.tagName.toLowerCase(),
    text: isTextBearing(el) ? normalizeText(el.textContent ?? '') : null,
    attributes: collectAttrs(el),
    cssPath: cssPathFrom(el as unknown as ElementLikeOf, ctx.stageRoot as unknown as ElementLikeOf),
    bbox: rectToCompositionBox(toRect(rect), ctx.stageRect, ctx.comp),
    sourceLocation: ctx.locateSource ? ctx.locateSource(el) : null,
    dataReviewId: nearestReviewId(el),
  };
}

type ElementLikeOf = {
  tagName: string;
  parentElement: ElementLikeOf | null;
  children: ArrayLike<ElementLikeOf>;
};

/** 组合坐标包围盒（供覆盖层/高亮框使用）。 */
export function compositionBoxOf(el: Element, ctx: PickContext): Box {
  return rectToCompositionBox(toRect(el.getBoundingClientRect()), ctx.stageRect, ctx.comp);
}

// ---------------------------------------------------------------- 判定链

function paints(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'html' || tag === 'body') return false;
  if (tag === 'img' || tag === 'video' || tag === 'canvas') return true;

  const style = getComputedStyle(el);
  if (isSvgTag(tag)) {
    // 注意：getComputedStyle 的 stroke-width 是带单位的字符串（如 `"3px"`），
    // `Number("3px")` 是 NaN，`NaN > 0` 为 false——这会让**所有纯描边**
    // （`fill:none` 的圆环、刻度线、路径）被判成「没画东西」而无法点选。
    // 必须用 parseFloat 取数值。
    const hasFill = hasPaintedFill(style);
    const hasStroke = hasPaintedStroke(style);
    if (tag === 'text' || tag === 'tspan') {
      return (el.textContent ?? '').trim().length > 0 || hasFill || hasStroke;
    }
    return hasFill || hasStroke;
  }

  if (hasVisibleBackground(style)) return true;
  if (Number.parseFloat(style.borderTopWidth || '0') > 0 && style.borderTopStyle !== 'none') {
    return true;
  }
  if (style.boxShadow && style.boxShadow !== 'none') return true;
  if (style.backgroundImage && style.backgroundImage !== 'none') return true;
  return false;
}

/** 数值型 CSS 值：容忍 `"3px"` / `"0.5"`，无法解析时返回 fallback。 */
function num(value: string | null | undefined, fallback: number): number {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** SVG fill 是否真的会画出来（`fill:none` / `fill-opacity:0` 都不算）。 */
function hasPaintedFill(style: CSSStyleDeclaration): boolean {
  const fill = style.fill;
  return fill !== 'none' && fill !== '' && num(style.fillOpacity, 1) > 0;
}

/** SVG stroke 是否真的会画出来（`stroke:none` / 宽度 0 / `stroke-opacity:0` 都不算）。 */
function hasPaintedStroke(style: CSSStyleDeclaration): boolean {
  const stroke = style.stroke;
  return stroke !== 'none' && stroke !== '' && num(style.strokeWidth, 0) > 0 && num(style.strokeOpacity, 1) > 0;
}

function hasVisibleBackground(style: CSSStyleDeclaration): boolean {
  const color = style.backgroundColor;
  if (!color || color === 'transparent') return false;
  const alpha = colorAlpha(color);
  return alpha === null ? true : alpha > 0;
}

/** 解析 rgb()/rgba() 的 alpha；其它写法（如 `color(display-p3 …)`）返回 null 视为不透明。 */
function colorAlpha(color: string): number | null {
  const match = /^rgba?\(([^)]+)\)$/.exec(color.trim());
  if (!match) return null;
  const parts = match[1].split(/[,/\s]+/).filter(Boolean);
  if (parts.length < 4) return 1;
  const alpha = Number(parts[3]);
  return Number.isFinite(alpha) ? alpha : 1;
}

/**
 * 元素在舞台上实际呈现的强度（0..1）。
 *
 * 只累乘 `opacity`——它是唯一会把整个元素（描边、填充、子元素）一起合成的属性。
 * `fill-opacity` / `stroke-opacity` 只影响各自的绘制，因此归到「元素自身最亮的一笔」：
 * 纯描边元素（`fill:none`）不会因为 `fill-opacity:0` 被误判为透明，
 * 反之 `fill-opacity:0` 的空心圆也不会仅凭描边被当成填充。
 */
function effectiveOpacity(el: Element, stageRoot: Element): number {
  let chain = 1;
  let node: Element | null = el;
  while (node) {
    chain *= num(getComputedStyle(node).opacity, 1);
    if (node === stageRoot) break;
    node = node.parentElement;
  }
  if (chain <= 0) return 0;

  const tag = el.tagName.toLowerCase();
  if (!isSvgTag(tag)) return chain;

  const style = getComputedStyle(el);
  const alphas: number[] = [];
  if (hasPaintedFill(style)) alphas.push(num(style.fillOpacity, 1));
  if (hasPaintedStroke(style)) alphas.push(num(style.strokeOpacity, 1));
  if ((tag === 'text' || tag === 'tspan') && (el.textContent ?? '').trim().length > 0) {
    alphas.push(num(style.fillOpacity, 1));
  }
  if (alphas.length === 0) return 0;
  return chain * Math.max(...alphas);
}

function fillsFrame(el: Element, ctx: PickContext): boolean {
  const area = ctx.comp.width * ctx.comp.height;
  if (area <= 0) return false;
  const box = compositionBoxOf(el, ctx);
  return bboxArea(box) / area > FILLS_FRAME_RATIO;
}

/**
 * 文本命中：在舞台内**直接扫描文本节点**，取命中点所在文本节点所属元素。
 *
 * 不从命中栈里的容器向下找——那会把整个舞台的文本都算进来，
 * 最终选中外层容器（实测会选中 `html` / 播放器包装 div）。
 */
function findNearText(
  _stack: Element[],
  x: number,
  y: number,
  stageRoot: Element,
  ctx: PickContext,
): Element | null {
  // 容差按舞台缩放比校正：ctx.comp.width 是合成逻辑宽，stageRect.width 是屏幕宽。
  const scale = ctx.comp.width > 0 ? ctx.stageRect.width / ctx.comp.width : 0;
  const walker = document.createTreeWalker(stageRoot, NodeFilter.SHOW_TEXT);
  let best: {el: Element; area: number} | null = null;
  let node = walker.nextNode();

  while (node) {
    const text = node.textContent ?? '';
    const parentTag = (node.parentElement?.tagName ?? '').toLowerCase();
    if (text.trim().length > 0 && !NON_RENDERED_TAGS.has(parentTag)) {
      const el = node.parentElement;
      if (el && effectiveOpacity(el, stageRoot) >= MIN_OPACITY) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const fontSize = Number.parseFloat(getComputedStyle(el).fontSize || '16');
        const pad = wordGapPadPx(Number.isFinite(fontSize) ? fontSize : 16, scale);
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width <= 0 || rect.height <= 0) continue;
          if (
            x >= rect.left - pad &&
            x <= rect.right + pad &&
            y >= rect.top - pad &&
            y <= rect.bottom + pad
          ) {
            const area = rect.width * rect.height;
            if (!best || area < best.area) best = {el, area};
            break;
          }
        }
      }
    }
    node = walker.nextNode();
  }

  return best ? (best as {el: Element; area: number}).el : null;
}

const NON_RENDERED_TAGS = new Set(['style', 'script', 'noscript', 'title', 'head', 'meta', 'link']);

/** `<tspan>` / 文本节点归并到最近的 `<text>`（Q9）。
 *
 * 只对 SVG 文本元素上溯；HTML 元素原地返回——否则会把容器一路爬到 `html`，
 * 产生毫无意义的指纹（实测踩过）。
 */
function climbToTextRoot(el: Element): Element {
  const tag = el.tagName.toLowerCase();
  if (tag !== 'tspan') return el;
  let node: Element = el;
  while (node.parentElement) {
    const parent = node.parentElement;
    if (parent.tagName.toLowerCase() === 'text') return parent;
    node = parent;
  }
  return el;
}

/** 只穿过纯 inline 包装层；遇 block 或自身有绘制即停。 */
function climb(el: Element, stageRoot: Element): Element {
  let node = el;
  for (;;) {
    const parent = node.parentElement;
    if (!parent || parent === stageRoot) return node;
    if (paints(node)) return node;
    const display = getComputedStyle(node).display;
    if (display !== 'inline' && display !== 'contents') return node;
    node = parent;
  }
}

// ---------------------------------------------------------------- 小工具

function isInsideStage(el: Element, stageRoot: Element): boolean {
  let node: Element | null = el;
  while (node) {
    if (node === stageRoot) return true;
    node = node.parentElement;
  }
  return false;
}

function containsPoint(rect: Rect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height;
}

function toRect(rect: DOMRect): Rect {
  return {left: rect.left, top: rect.top, width: rect.width, height: rect.height};
}

function isSvgTag(tag: string): boolean {
  return SVG_TAGS.has(tag);
}

const SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'use',
  'image',
  'mask',
  'pattern',
  'foreignobject',
]);

function isTextBearing(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'text' || tag === 'tspan') return true;
  if (SVG_TAGS.has(tag)) return false;
  if (tag === 'img' || tag === 'video' || tag === 'canvas' || tag === 'input') return false;
  return (el.textContent ?? '').trim().length > 0;
}

/** 折叠连续空白为单空格并去首尾（R3-PICK-17）。 */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * 收集要展示/落盘的属性。
 *
 * `data-vibe-src` / `data-vibe-key` 是构建期 shim 写在**真实 DOM** 上的属性
 * （见 `src/preview/jsx-dev-runtime-shim.ts`），这里只是读出来，
 * 让指纹自带「定义指针」，便于人工核对与后续解析。
 */
function collectAttrs(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of [
    'fill',
    'stroke',
    'src',
    'href',
    'class',
    'data-vibe-src',
    'data-vibe-key',
  ]) {
    const value = el.getAttribute(name);
    if (value !== null && value !== '') out[name] = value;
  }
  return out;
}

function nearestReviewId(el: Element): string | null {
  let node: Element | null = el;
  while (node) {
    const value = node.getAttribute('data-review-id');
    if (value) return value;
    node = node.parentElement;
  }
  return null;
}
