/** 构建期 JSX 定义扫描：只读解析被审项目源码，产出 `jsx-manifest.json`。
 *
 * 为什么只读扫描而不是改写源码再编译：
 * - 改写会改变列号，破坏 Remotion 已有的 `_remotionInternalStack`（Sequence 级定位）。
 * - 只读扫描零风险；运行期由 jsxDEV shim 把 `data-vibe-src` 写到 DOM 上。
 *
 * 关键约束：
 * - `file` 一律项目相对（正斜杠），绝不含绝对路径 / `..` / `node_modules`。
 * - `sourceSha256` 用**原始源码切片字节**（`code.slice(startOffset, endOffset)`），
 *   不折叠空白——「改了就是改了」，不做模糊匹配。
 * - `start` 是 1-based 行列，与 esbuild `jsxDEV` 第 5 参数的 `{lineNumber, columnNumber}`
 *   完全一致（已实测），因此 manifest 键与 DOM 上的 `data-vibe-src` 可直接对撞。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {parse} from '@babel/parser';
import type {JsxDefinition, JsxManifest} from '../shared/jsx-manifest.ts';
import {definitionIdOf, isSafeProjectRelative} from '../shared/jsx-manifest.ts';

/** 需要建立定义的宿主元素（小写）。自定义组件（大写开头）不参与。 */
const HOST_TAGS = new Set([
  'a', 'article', 'aside', 'audio', 'b', 'button', 'canvas', 'circle', 'code',
  'defs', 'div', 'ellipse', 'em', 'footer', 'g', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'header', 'i', 'iframe', 'image', 'img', 'input', 'label', 'li', 'line',
  'lineargradient', 'main', 'marker', 'mask', 'nav', 'ol', 'p', 'path', 'pattern',
  'polygon', 'polyline', 'radialgradient', 'rect', 'section', 'select', 'small',
  'span', 'stop', 'strong', 'svg', 'table', 'tbody', 'td', 'text', 'textarea',
  'tfoot', 'th', 'thead', 'tr', 'tspan', 'ul', 'use', 'video',
]);

/** 扫描时跳过的目录（构建产物、依赖、隐藏目录）。 */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'out', 'review']);

const SOURCE_EXT = /\.(tsx|jsx)$/i;

export type ScanOptions = {
  /** 项目根（绝对路径）。 */
  projectDir: string;
  /** 遍历起点（通常 `<projectDir>/src`），不存在时退回 projectDir。 */
  entryDir?: string;
  /** 单文件大小上限，避免误扫超大产物。 */
  maxFileBytes?: number;
};

export type ScanResult = {
  manifest: JsxManifest;
  filesScanned: number;
  filesFailed: Array<{file: string; message: string}>;
};

/**
 * 扫描项目源码，建立定义表。
 *
 * 解析失败的文件**不致命**：记入 `filesFailed` 并跳过（manifest 只是附加精度，
 * 某个文件语法不认识不应让整个打包失败）。
 */
export function scanProject(options: ScanOptions): ScanResult {
  const {projectDir} = options;
  const root = options.entryDir && fs.existsSync(options.entryDir) ? options.entryDir : projectDir;
  const maxFileBytes = options.maxFileBytes ?? 2 * 1024 * 1024;

  const definitions: Record<string, JsxDefinition> = {};
  const filesFailed: ScanResult['filesFailed'] = [];
  let filesScanned = 0;

  for (const absFile of walkSourceFiles(root)) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absFile);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > maxFileBytes) continue;

    const rel = toProjectRelative(projectDir, absFile);
    if (!rel || !isSafeProjectRelative(rel)) continue;

    let code: string;
    try {
      code = fs.readFileSync(absFile, 'utf8');
    } catch (err) {
      filesFailed.push({file: rel, message: (err as Error).message});
      continue;
    }

    filesScanned += 1;
    try {
      scanFile(code, rel, definitions);
    } catch (err) {
      filesFailed.push({file: rel, message: (err as Error).message});
    }
  }

  return {manifest: {version: 1, definitions}, filesScanned, filesFailed};
}

/** 扫描单个文件源码，把宿主元素定义写进 `definitions`（键 = definitionId）。 */
export function scanFile(
  code: string,
  relFile: string,
  definitions: Record<string, JsxDefinition>,
): void {
  const ast = parse(code, {
    sourceType: 'module',
    // 允许 TSX 与装饰器等常见语法；错误不抛到调用方以外。
    plugins: ['jsx', 'typescript', 'decorators-legacy', 'classProperties'],
    ranges: true,
    errorRecovery: false,
  });

  walk(ast.program as unknown as AstNode, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    const nameNode = node.name as AstNode | undefined;
    if (!nameNode || nameNode.type !== 'JSXIdentifier') return;
    const tag = String(nameNode.name);
    if (!HOST_TAGS.has(tag)) return;

    const opening = node as AstNode & {
      loc?: {start: {line: number; column: number}};
      start?: number;
      end?: number;
    };
    if (!opening.loc || typeof opening.start !== 'number') return;

    // 元素整体（含闭合标签）的结束位置：取 JSXElement 的 end；
    // 自闭合元素本身就是 opening element。
    const elementEnd = (node.__elementEnd as number | undefined) ?? opening.end;
    if (typeof elementEnd !== 'number') return;

    const startLine = opening.loc.start.line;
    const startColumn = opening.loc.start.column + 1; // 1-based
    const endPoint = offsetToLineColumn(code, elementEnd);

    const slice = code.slice(opening.start, elementEnd);
    const definitionId = definitionIdOf(relFile, {line: startLine, column: startColumn});
    // 同一定义重复出现（同一位置只可能一次）时保留首个。
    if (definitions[definitionId]) return;

    definitions[definitionId] = {
      file: relFile,
      tagName: tag,
      start: {line: startLine, column: startColumn},
      end: endPoint,
      sourceSha256: sha256(slice),
    };
  });
}

/** 把 JSXElement 的 end 记到其 opening element 上，供 `scanFile` 读取。 */
type AstNode = {
  type: string;
  name?: AstNode;
  loc?: {start: {line: number; column: number}; end: {line: number; column: number}};
  start?: number;
  end?: number;
  [key: string]: unknown;
};

function walk(node: AstNode, visit: (n: AstNode) => void): void {
  if (!node || typeof node !== 'object') return;
  visit(node);

  // JSXElement：把整体 end 挂到 openingElement 上。
  if (node.type === 'JSXElement') {
    const opening = node.openingElement as AstNode | undefined;
    if (opening && typeof node.end === 'number') {
      opening.__elementEnd = node.end;
    }
  }

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && typeof (item as AstNode).type === 'string') {
          walk(item as AstNode, visit);
        }
      }
    } else if (value && typeof value === 'object' && typeof (value as AstNode).type === 'string') {
      walk(value as AstNode, visit);
    }
  }
}

/** 字节偏移 → 1-based 行列（列按 UTF-16 code unit 计，与 esbuild 一致）。 */
export function offsetToLineColumn(
  code: string,
  offset: number,
): {line: number; column: number} {
  let line = 1;
  let lineStart = 0;
  const end = Math.min(offset, code.length);
  for (let i = 0; i < end; i++) {
    if (code.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return {line, column: end - lineStart + 1};
}

export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 绝对路径 → 项目相对路径（正斜杠）。不在项目内返回 null。 */
export function toProjectRelative(projectDir: string, absFile: string): string | null {
  const rel = path.relative(projectDir, absFile);
  if (rel.length === 0) return null;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

function* walkSourceFiles(dir: string): Generator<string> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, {withFileTypes: true});
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      yield* walkSourceFiles(full);
    } else if (entry.isFile() && SOURCE_EXT.test(entry.name)) {
      yield full;
    }
  }
}

/** manifest 落盘（原子：同目录 tmp → rename）。 */
export function writeManifest(manifest: JsxManifest, outFile: string): void {
  const dir = path.dirname(outFile);
  fs.mkdirSync(dir, {recursive: true});
  const tmp = path.join(
    dir,
    `.${path.basename(outFile)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );
  fs.writeFileSync(tmp, `${JSON.stringify(manifest)}\n`, 'utf8');
  fs.renameSync(tmp, outFile);
}

/** 读 manifest（不存在 / 损坏返回 null，绝不抛错）。 */
export function readManifest(file: string): JsxManifest | null {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (parsed as JsxManifest).version !== 1 ||
      typeof (parsed as JsxManifest).definitions !== 'object'
    ) {
      return null;
    }
    return parsed as JsxManifest;
  } catch {
    return null;
  }
}
