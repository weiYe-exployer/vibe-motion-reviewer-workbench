/** JSX 定义 manifest：纯函数与类型，Node 与浏览器共用。
 *
 * 构建期由 `src/server/jsx-manifest.ts` 只读扫描源码生成；
 * 运行期浏览器读 `GET /api/jsx-manifest`，点选时把 DOM 上的
 * `data-vibe-src` 解析成定义；服务端提交时**以同一份 manifest 为准**复核。
 *
 * 设计约束（见 doc/jsx-source-annotations-plan.md）：
 * - 键 = `${file}:${line}:${column}`（1-based，与 esbuild jsxDEV 的 source 参数一致）。
 * - `file` 是**项目相对**路径（正斜杠），绝不含绝对路径 / `..` / `node_modules`。
 * - `sourceSha256` 用**原始源码切片字节**计算，不折叠空白——保证「改了就是改了」。
 */

import type {JsxAnchor, JsxAnchorInstance, JsxAnchorInstanceKind} from './types.ts';

export type JsxDefinition = {
  /** 项目相对，正斜杠，如 `src/Act2.tsx`。 */
  file: string;
  /** 小写宿主标签。 */
  tagName: string;
  /** 1-based，指向 `<`。 */
  start: {line: number; column: number};
  /** 1-based，指向元素闭合 `>` 之后（半开区间的右端）。 */
  end: {line: number; column: number};
  /** 源码切片（`start`..`end`）的 sha256。 */
  sourceSha256: string;
};

export type JsxManifest = {
  version: 1;
  definitions: Record<string, JsxDefinition>;
};

/** 精度：读时计算，不落盘（落盘的 `precision` 是创建时的快照）。 */
export type JsxPrecision = 'precise-jsx' | 'precise-jsx-stale' | 'container-anchor' | 'unresolved';

/** 生成 definitionId：与 `data-vibe-src` 的字符串完全一致。 */
export function definitionIdOf(
  file: string,
  start: {line: number; column: number},
): string {
  return `${file}:${start.line}:${start.column}`;
}

/** 解析 `data-vibe-src` / definitionId。格式不合法返回 null。 */
export function parseDefinitionId(
  id: string,
): {file: string; line: number; column: number} | null {
  // 文件名可能含 ':'（Windows 盘符不会出现在项目相对路径里，但为稳妥从右往左切）。
  const match = /^(.*):(\d+):(\d+)$/.exec(id);
  if (!match) return null;
  const [, file, line, column] = match;
  const lineNum = Number(line);
  const colNum = Number(column);
  if (!file || !Number.isInteger(lineNum) || !Number.isInteger(colNum)) return null;
  if (lineNum < 1 || colNum < 1) return null;
  return {file, line: lineNum, column: colNum};
}

/**
 * 路径是否为可接受的项目相对路径。
 *
 * 拒绝：绝对路径（`/`、盘符）、`..` 段、`node_modules`、反斜杠、空串。
 */
export function isSafeProjectRelative(file: string): boolean {
  if (file.length === 0) return false;
  if (file.startsWith('/') || file.startsWith('\\')) return false;
  if (/^[a-z]:/i.test(file)) return false;
  if (file.includes('\\')) return false;
  const segments = file.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === '')) return false;
  if (segments.includes('node_modules')) return false;
  return true;
}

/** 查定义。键不存在或 manifest 为空返回 null。 */
export function lookupDefinition(
  manifest: JsxManifest | null | undefined,
  definitionId: string,
): JsxDefinition | null {
  if (!manifest || manifest.version !== 1) return null;
  const def = manifest.definitions[definitionId];
  return def ?? null;
}

/**
 * 把「客户端声称的实例线索」规范化成可信形态。
 *
 * 只接受三种 kind；`value` 必须是非空字符串。其余一律丢弃（返回 null），
 * 避免客户端塞进任意对象污染落盘。
 */
export function sanitizeInstance(v: unknown): JsxAnchorInstance | null {
  if (!isPlainRecord(v)) return null;
  const kind = v.kind;
  const value = v.value;
  if (kind !== 'data-review-id' && kind !== 'react-key' && kind !== 'css-path') return null;
  if (typeof value !== 'string' || value.length === 0) return null;
  return {kind, value};
}

/** 实例线索的重排风险：只有 data-review-id 是稳定身份。 */
export function instanceRiskOf(kind: JsxAnchorInstanceKind | null): 'none' | 'reorder' {
  return kind === 'data-review-id' ? 'none' : 'reorder';
}

/**
 * 由**服务端可信 manifest** 组装完整 `JsxAnchor`。
 *
 * 客户端只提供 `definitionId` 与实例线索；文件/范围/源码哈希全部来自 manifest。
 * 定义不存在 → null（调用方应显式拒绝或降级，绝不凭空造）。
 */
export function buildJsxAnchor(input: {
  manifest: JsxManifest | null | undefined;
  definitionId: string;
  instance: JsxAnchorInstance | null;
}): JsxAnchor | null {
  const parsed = parseDefinitionId(input.definitionId);
  if (!parsed) return null;
  const def = lookupDefinition(input.manifest, input.definitionId);
  if (!def) return null;
  if (!isSafeProjectRelative(def.file)) return null;
  // 键必须自洽：manifest 里的键与 def.file/start 指向同一位置。
  if (definitionIdOf(def.file, def.start) !== input.definitionId) return null;

  return {
    definitionId: input.definitionId,
    file: def.file,
    tagName: def.tagName,
    start: {line: def.start.line, column: def.start.column},
    end: {line: def.end.line, column: def.end.column},
    sourceSha256: def.sourceSha256,
    instance: input.instance,
    instanceRisk: instanceRiskOf(input.instance?.kind ?? null),
    precision: 'element',
  };
}

/**
 * 读时复核：拿已存锚点的 `sourceSha256` 与当前 manifest 同键定义比较。
 *
 * - 无锚点 → `container-anchor`（旧标注，行为不变）。
 * - manifest 里没有该键（重建后行号漂移 / 源码已删）→ `unresolved`，需复核。
 * - 哈希一致 → `precise-jsx`。
 * - 哈希不一致 → `precise-jsx-stale`，需复核；**不改写已存值**。
 */
export function classifyJsxAnchor(input: {
  anchor: JsxAnchor | null | undefined;
  manifest: JsxManifest | null | undefined;
}): {precision: JsxPrecision; needsReview: boolean; reason?: string} {
  const {anchor, manifest} = input;
  if (!anchor || anchor.precision !== 'element') {
    return {precision: 'container-anchor', needsReview: false};
  }
  if (!isSafeProjectRelative(anchor.file)) {
    return {precision: 'unresolved', needsReview: true, reason: '记录的文件路径不安全'};
  }
  const def = lookupDefinition(manifest, anchor.definitionId);
  if (!def) {
    return {
      precision: 'unresolved',
      needsReview: true,
      reason: '当前构建中找不到该 JSX 定义（源码可能已改动或删除）',
    };
  }
  if (def.sourceSha256 !== anchor.sourceSha256) {
    return {
      precision: 'precise-jsx-stale',
      needsReview: true,
      reason: '该 JSX 元素源码已变更',
    };
  }
  return {precision: 'precise-jsx', needsReview: false};
}

/** 供 UI 显示的可复制位置文本：`src/Act2.tsx:31:9`。 */
export function formatJsxLocation(anchor: JsxAnchor): string {
  return `${anchor.file}:${anchor.start.line}:${anchor.start.column}`;
}

/** 供 UI 显示的源码范围文本：`31:9 – 31:38`。 */
export function formatJsxRange(anchor: JsxAnchor): string {
  return `${anchor.start.line}:${anchor.start.column} – ${anchor.end.line}:${anchor.end.column}`;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
