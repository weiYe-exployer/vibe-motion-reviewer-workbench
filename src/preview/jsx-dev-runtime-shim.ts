/** jsxDEV 运行时 shim：把**定义指针**写到宿主元素上（构建期 manifest 的键）。
 *
 * 工作原理（已实测）：
 * - esbuild 在 `jsxDev: true` 下把 `{fileName, lineNumber, columnNumber}` 作为
 *   `jsxDEV` 的第 5 个参数传入（1-based）。React 19 本身丢弃该参数。
 * - 本模块经 webpack alias 顶替 `react/jsx-dev-runtime`，在透传前把
 *   `data-vibe-src="<项目相对 file>:<line>:<column>"` 与 `data-vibe-key` 注入宿主元素。
 *
 * **与 Remotion 共存的关键**：`@remotion/bundler/dist/setup-sequence-stack-traces.js`
 * 会 `require('react/jsx-dev-runtime')` 并改写 `default.jsxDEV`，以给 Sequence 等注入
 * `_remotionInternalStack`。因此本模块必须导出一个**可被改写的 default 对象**，
 * 且命名导出在调用时转发到该对象 —— 这样 Remotion 的代理包住我们，两者叠加。
 * （实测：`data-vibe-src` 与 `_remotionInternalStack` 同时存在。）
 *
 * 安全边界：
 * - 只对**宿主元素**（`typeof type === 'string'`）注入，自定义组件不碰。
 * - 只对**项目内**相对路径注入；`node_modules`、项目外一律跳过。
 * - 不改变渲染结果，仅多一个 `data-*`。
 */

import * as devNs from '@vibe/real-jsx-dev-runtime';
import * as prodNs from '@vibe/real-jsx-runtime';

function pick<T>(ns: unknown, name: string): T {
  const record = ns as Record<string, unknown> | undefined;
  const fallback = (record?.default ?? record) as Record<string, unknown> | undefined;
  return (record?.[name] ?? fallback?.[name]) as T;
}

type JsxFn = (...args: any[]) => unknown;

const realJsxDev = pick<JsxFn>(devNs, 'jsxDEV');
const realJsx = pick<JsxFn>(prodNs, 'jsx');
const realJsxs = pick<JsxFn>(prodNs, 'jsxs');
const realFragment = pick<unknown>(devNs, 'Fragment');

type JsxSource = {
  fileName?: unknown;
  lineNumber?: unknown;
  columnNumber?: unknown;
};

/**
 * 绝对路径 → 项目相对路径。规则与 Remotion 的 `getSourceFileName` 保持一致
 * （正斜杠、大小写处理、尾斜杠），否则 manifest 键与 `data-vibe-src` 会对不上。
 */
export function toProjectRelative(fileName: string): string | null {
  const w = typeof window === 'undefined' ? null : (window as unknown as {
    remotion_cwd?: unknown;
  });
  const cwd = w?.remotion_cwd;
  if (typeof cwd !== 'string' || cwd.length === 0) return null;

  const normalized = fileName.replaceAll('\\', '/');
  const root = cwd.replaceAll('\\', '/').replace(/\/+$/, '');
  const caseInsensitive = /^[a-z]:\//i.test(normalized) || /^[a-z]:\//i.test(root);
  const comparableName = caseInsensitive ? normalized.toLowerCase() : normalized;
  const comparableRoot = caseInsensitive ? root.toLowerCase() : root;
  if (!comparableName.startsWith(`${comparableRoot}/`)) return null;
  return normalized.slice(root.length + 1);
}

/** 定义指针字符串；不在项目内 / 非法时返回 null。 */
export function annotationOf(source: JsxSource | undefined): string | null {
  if (!source) return null;
  const {fileName, lineNumber, columnNumber} = source;
  if (typeof fileName !== 'string') return null;
  if (typeof lineNumber !== 'number' || !Number.isInteger(lineNumber) || lineNumber < 1) return null;
  if (typeof columnNumber !== 'number' || !Number.isInteger(columnNumber) || columnNumber < 1) {
    return null;
  }
  const rel = toProjectRelative(fileName);
  if (!rel || rel.startsWith('..') || rel.includes('node_modules/')) return null;
  return `${rel}:${lineNumber}:${columnNumber}`;
}

function withAnnotations(type: unknown, props: unknown, key: unknown, source: JsxSource | undefined): unknown {
  if (typeof type !== 'string') return props;
  const annotation = annotationOf(source);
  if (!annotation) return props;

  const next: Record<string, unknown> = {...((props ?? {}) as Record<string, unknown>)};
  next['data-vibe-src'] = annotation;
  if (key !== undefined && key !== null) next['data-vibe-key'] = String(key);
  return next;
}

/**
 * 可被 Remotion 改写的 default 对象。
 *
 * Remotion 会把它替换成 Proxy（注入 `_remotionInternalStack` 后调用原函数），
 * 因此这里的方法必须是**转发**到当前对象自身的，而不是捕获 `realJsxDev`。
 */
const api = {
  jsxDEV(
    type: unknown,
    props: unknown,
    key: unknown,
    isStatic: unknown,
    source: JsxSource | undefined,
    self: unknown,
  ) {
    return realJsxDev(
      type,
      withAnnotations(type, props, key, source),
      key,
      isStatic,
      source,
      self,
    );
  },
  jsx(type: unknown, props: unknown, key: unknown) {
    return realJsx(type, props, key);
  },
  jsxs(type: unknown, props: unknown, key: unknown) {
    return realJsxs(type, props, key);
  },
  Fragment: realFragment,
};

export default api;

// 命名导出在**调用时**转发到 default 对象，保证 Remotion 改写 default 后仍然生效。
export const Fragment = realFragment;
export const jsxDEV = (...args: unknown[]) =>
  (api.jsxDEV as (...a: unknown[]) => unknown)(...args);
export const jsx = (...args: unknown[]) => (api.jsx as (...a: unknown[]) => unknown)(...args);
export const jsxs = (...args: unknown[]) => (api.jsxs as (...a: unknown[]) => unknown)(...args);
