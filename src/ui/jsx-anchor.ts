/** 浏览器侧：从点选元素解析 JSX 定义指针，组装可提交的引用。
 *
 * 分工（重要）：
 * - 这里只**读取** DOM 上的 `data-vibe-src` / `data-vibe-key` 与 manifest，
 *   得出 `definitionId` 与实例线索（React key 或 cssPath）。
 * - 文件/范围/源码哈希**不由客户端声称**：提交时只送 `definitionId` + 实例，
 *   服务端用同一份可信 manifest 复核后补齐完整 `jsxAnchor`。
 * - 拿不到定义 → 返回 null，调用方降级为容器锚点（不伪造）。
 */

import type {ElementFingerprint, JsxAnchorInstance} from '../shared/types.ts';
import type {JsxDefinition, JsxManifest} from '../shared/jsx-manifest.ts';
import {isSafeProjectRelative, lookupDefinition} from '../shared/jsx-manifest.ts';

export type ResolvedJsxTarget = {
  /** 定义指针（`file:line:column`），与 manifest 键一致。 */
  definitionId: string;
  definition: JsxDefinition;
  instance: JsxAnchorInstance | null;
};

/**
 * 从元素读定义指针。
 *
 * 自身没有 `data-vibe-src` 时**向上找最近祖先**——React 的 DOM 结构里，
 * 有时命中层命中的是宿主元素的包装节点（例如 SVG 的 `<g>` 包裹），
 * 此时仍然指向那个真实的 JSX 定义。
 */
export function findDefinitionId(el: Element | null): string | null {
  let node: Element | null = el;
  while (node) {
    const value = node.getAttribute('data-vibe-src');
    if (value && value.length > 0) return value;
    node = node.parentElement;
  }
  return null;
}

/** 从元素读 React key（shim 注入的 `data-vibe-key`）。 */
export function findReactKey(el: Element | null): string | null {
  let node: Element | null = el;
  while (node) {
    const value = node.getAttribute('data-vibe-key');
    if (value !== null && value.length > 0) return value;
    node = node.parentElement;
  }
  return null;
}

/**
 * 组装实例线索，优先级：**元素自身** `data-review-id` > React key > cssPath。
 *
 * 关键区别：只看**元素自身**的 `data-review-id`，不看祖先。
 * 循环生成的同构元素（如 16 个齿共用一个 `<g data-review-id="act2-gear">` 容器）
 * 若采信祖先 ID，所有齿的实例线索会完全相同，看起来「精确」却无法区分。
 * 祖先 ID 仍会体现在 `fingerprint.dataReviewId`（元素归属哪一组），
 * 但**实例身份**必须用能区分彼此的那一维（React key / cssPath）。
 */
export function resolveInstance(el: Element, fingerprint: ElementFingerprint): JsxAnchorInstance {
  const ownReviewId = el.getAttribute('data-review-id');
  if (ownReviewId) {
    return {kind: 'data-review-id', value: ownReviewId};
  }
  const key = findReactKey(el);
  if (key !== null) return {kind: 'react-key', value: key};
  return {kind: 'css-path', value: fingerprint.cssPath};
}

/**
 * 解析点选元素的精确 JSX 目标。
 *
 * manifest 为空 / 没有 `data-vibe-src` / 定义不在 manifest 里 → null（降级）。
 */
export function resolveJsxTarget(
  el: Element | null,
  fingerprint: ElementFingerprint,
  manifest: JsxManifest | null,
): ResolvedJsxTarget | null {
  if (!el || !manifest) return null;
  const definitionId = findDefinitionId(el);
  if (!definitionId) return null;
  const definition = lookupDefinition(manifest, definitionId);
  if (!definition) return null;
  // 服务端还会再校验一次；这里先挡掉明显不安全的路径。
  if (!isSafeProjectRelative(definition.file)) return null;
  return {definitionId, definition, instance: resolveInstance(el, fingerprint)};
}

/**
 * 判断两个实例线索是否**足以区分**两个点选目标。
 *
 * 同一个定义（如 16 个齿共用一个 `<rect>`）下，若两条 note 的实例线索完全相同，
 * UI 必须显式告知「这两条无法区分」，而不是假装精确。
 */
export function instancesDistinguish(
  a: JsxAnchorInstance | null,
  b: JsxAnchorInstance | null,
): boolean {
  if (!a || !b) return false;
  return a.kind === b.kind && a.value !== b.value;
}
