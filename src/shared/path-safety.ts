/** 静态路径安全：纯判定，供静态服务与单元测试共用（R7 / PATH-01..10）。
 *
 * 判定顺序（任一失败即拒绝，不抛错）：
 *   1. 类型 / NUL / 反斜杠
 *   2. 绝对路径（前导 `/` 或 `X:` 盘符）
 *   3. URL 解码一次（失败视为非法），解码后重跑 1–2
 *   4. 逐段拒绝 `..`，丢弃 `.`
 *   5. 空路径 → 映射到 index 文件
 *   6. 词法包含检查（必须落在 root 内）
 *   7. realpath 包含检查（挡符号链接逃逸）
 *
 * 注意：HTTP 请求路径通常形如 `/bundle.js`，调用方需先剥掉**单个**前导 `/`
 * （可用本模块的 `stripLeadingSlash`）。刻意不在这里自动剥，否则 `"/etc/passwd"`
 * 这类绝对路径会被误当作项目内相对路径放行（PATH-05）。
 */

import path from 'node:path';
import fs from 'node:fs';

export type PathRejection =
  | 'invalid-input'
  | 'absolute'
  | 'backslash'
  | 'nul'
  | 'traversal'
  | 'symlink'
  | 'outside-root';

export type PathCheck =
  | {allowed: true; resolved: string}
  | {allowed: false; reason: PathRejection};

export type ResolveOptions = {
  /** 注入 realpath（测试用）；返回 null 表示路径不存在。缺省用 fs.realpathSync。 */
  realpath?: (p: string) => string | null;
  /** 空路径时映射到的文件名，缺省 `index.html`。 */
  indexFile?: string;
};

/** 剥掉单个前导 `/`；不改动其余内容。 */
export function stripLeadingSlash(urlPath: string): string {
  return urlPath.startsWith('/') ? urlPath.slice(1) : urlPath;
}

export type NormalizedPath =
  | {ok: true; segments: string[]}
  | {ok: false; reason: PathRejection};

/**
 * 词法规范化：只做解码与段级判定，不碰文件系统。
 * 空串 → `{ok:true, segments:[]}`（由 `resolveSafePath` 映射为 index）。
 */
export function normalizeRequestPath(urlPath: string): NormalizedPath {
  const first = checkRaw(urlPath);
  if (first) return {ok: false, reason: first};

  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return {ok: false, reason: 'invalid-input'};
  }

  // 解码可能引入新的危险字符（%2e%2e%2f → ../），必须重判。
  const second = checkRaw(decoded);
  if (second) return {ok: false, reason: second};

  const segments: string[] = [];
  for (const raw of decoded.split('/')) {
    if (raw === '' || raw === '.') continue;
    if (raw === '..') return {ok: false, reason: 'traversal'};
    segments.push(raw);
  }
  return {ok: true, segments};
}

function checkRaw(value: string): PathRejection | null {
  if (typeof value !== 'string') return 'invalid-input';
  if (value.includes('\0')) return 'nul';
  if (value.includes('\\')) return 'backslash';
  if (value.startsWith('/')) return 'absolute';
  if (/^[a-zA-Z]:/.test(value)) return 'absolute';
  return null;
}

/** `candidate` 是否等于 `root` 或位于其下（纯字符串判定，需先规范化）。 */
export function isPathInside(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  if (resolvedCandidate === resolvedRoot) return true;
  return resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

/**
 * 词法 + 符号链接双重防护。
 *
 * 文件合法但不存在 → `{allowed:true, resolved}`，由上层返回 404（PATH-10）。
 */
export function resolveSafePath(
  root: string,
  urlPath: string,
  options: ResolveOptions = {},
): PathCheck {
  const normalized = normalizeRequestPath(urlPath);
  if (!normalized.ok) return {allowed: false, reason: normalized.reason};

  const indexFile = options.indexFile ?? 'index.html';
  const resolvedRoot = path.resolve(root);
  const resolved =
    normalized.segments.length === 0
      ? path.resolve(resolvedRoot, indexFile)
      : path.resolve(resolvedRoot, ...normalized.segments);

  if (!isPathInside(resolvedRoot, resolved)) {
    return {allowed: false, reason: 'outside-root'};
  }

  // 符号链接：两边都取 realpath 后仍需保持包含关系。
  const realpath = options.realpath ?? defaultRealpath;
  const realRoot = realpath(resolvedRoot) ?? resolvedRoot;
  const realResolved = realpath(resolved);

  if (realResolved === null) {
    // 不存在：无法判断链接，词法已保证在 root 内。
    return {allowed: true, resolved};
  }
  if (!isPathInside(realRoot, realResolved)) {
    return {allowed: false, reason: 'symlink'};
  }
  return {allowed: true, resolved: realResolved};
}

function defaultRealpath(p: string): string | null {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}
