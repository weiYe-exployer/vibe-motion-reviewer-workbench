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

  visitNode(
    ast.program as unknown as AstNode,
    {parent: null, ancestors: [], scope: null, pendingScope: null},
    code,
    relFile,
    definitions,
  );
}

/**
 * 遍历上下文。
 *
 * - `parent`：最近一层 JSXElement 父节点（用于 `contextKey` 的父签名与兄弟签名）；
 * - `ancestors`：祖先宿主标签链（含稳定 `data-review-id` / 字面量 `key`），用于 `scopeKey`；
 * - `scope`：最近的**命名**组件 / 函数作用域（匿名则保持 null）；
 * - `pendingScope`：`const X = () => …` 里从声明符传来的候选名，只对 `init` 生效。
 */
type ScopeAncestor = {tag: string; stable: string | null};
type ScanContext = {
  parent: AstNode | null;
  ancestors: ScopeAncestor[];
  scope: string | null;
  pendingScope: string | null;
};

/** Babel AST 节点的最小视图（只读，不修改原树）。 */
type AstNode = {
  type: string;
  name?: AstNode;
  namespace?: AstNode;
  value?: unknown;
  raw?: string;
  selfClosing?: boolean;
  expression?: AstNode;
  argument?: AstNode;
  quasis?: AstNode[];
  expressions?: AstNode[];
  openingElement?: AstNode;
  children?: AstNode[];
  attributes?: AstNode[];
  loc?: {start: {line: number; column: number}; end: {line: number; column: number}};
  start?: number;
  end?: number;
  [key: string]: unknown;
};

function visitNode(
  node: AstNode,
  ctx: ScanContext,
  code: string,
  relFile: string,
  definitions: Record<string, JsxDefinition>,
): void {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'JSXElement') {
    visitJsxElement(node, ctx, code, relFile, definitions);
    return;
  }
  // 命名组件 / 函数作用域：只在**能静态识别名字**时记录，匿名一律保持 null。
  // `const X = () => …` 的名字来自外层声明符（`pendingScope`），只作用于该函数。
  const scopeName = scopeNameOf(node) ?? (isFunctionNode(node) ? ctx.pendingScope : null);
  const childCtx = scopeName ? {...ctx, scope: scopeName, pendingScope: null} : ctx;
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    if (key === '__elementEnd') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && typeof (item as AstNode).type === 'string') {
          visitNode(item as AstNode, childCtx, code, relFile, definitions);
        }
      }
    } else if (value && typeof value === 'object' && typeof (value as AstNode).type === 'string') {
      // `const X = () => …` / `const X = function () {…}`：把声明符名字交给 init。
      const nextCtx =
        node.type === 'VariableDeclarator' && key === 'init'
          ? {...childCtx, pendingScope: declaratorName(node)}
          : childCtx;
      visitNode(value as AstNode, nextCtx, code, relFile, definitions);
    }
  }
}

/** 能静态识别的组件 / 函数名：函数声明、类声明、具名函数表达式。 */
function scopeNameOf(node: AstNode): string | null {
  switch (node.type) {
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return identifierName(node.id as AstNode | undefined);
    default:
      return null;
  }
}

function isFunctionNode(node: AstNode): boolean {
  return (
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionExpression' ||
    node.type === 'FunctionDeclaration'
  );
}

function declaratorName(node: AstNode): string | null {
  return identifierName(node.id as AstNode | undefined);
}

function identifierName(node: AstNode | undefined): string | null {
  if (!node || node.type !== 'Identifier') return null;
  // `AstNode.name` 的静态类型是 AstNode（用于 JSX 标签），Identifier 上实际是字符串。
  const raw = (node as unknown as {name?: unknown}).name;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

function visitJsxElement(
  node: AstNode,
  ctx: ScanContext,
  code: string,
  relFile: string,
  definitions: Record<string, JsxDefinition>,
): void {
  const opening = node.openingElement as AstNode | undefined;
  const tag = hostTagName(opening);

  // 先递归子节点、再登记自身（后序）：定义表按「最内层优先」排列，
  // 这样 `Object.values(definitions)[0]` 指向具体元素而不是包裹它的容器。
  // 祖先链只收**稳定**信息：宿主标签 + 字面量 `data-review-id` / `key`。
  const childCtx: ScanContext = {
    ...ctx,
    parent: node,
    pendingScope: null,
    ancestors: tag
      ? [...ctx.ancestors, {tag, stable: stableAncestorOf(opening)}]
      : ctx.ancestors,
  };
  for (const child of (node.children as AstNode[] | undefined) ?? []) {
    visitNode(child, childCtx, code, relFile, definitions);
  }
  // 属性值里的表达式也可能包含 JSX；用同一父节点作为上下文。
  for (const attr of (opening?.attributes as AstNode[] | undefined) ?? []) {
    visitNode(attr, childCtx, code, relFile, definitions);
  }

  if (opening && tag) {
    const loc = opening.loc?.start;
    if (loc && typeof opening.start === 'number') {
      const elementEnd =
        typeof node.end === 'number'
          ? node.end
          : typeof opening.end === 'number'
            ? opening.end
            : null;
      if (elementEnd !== null) {
        const startLine = loc.line;
        const startColumn = loc.column + 1; // 1-based
        const endPoint = offsetToLineColumn(code, elementEnd);
        const slice = code.slice(opening.start, elementEnd);
        const definitionId = definitionIdOf(relFile, {line: startLine, column: startColumn});
        if (!definitions[definitionId]) {
          const stableId = literalReviewId(opening);
          const scope = scopeOf(ctx, relFile);
          definitions[definitionId] = {
            file: relFile,
            tagName: tag,
            start: {line: startLine, column: startColumn},
            end: endPoint,
            sourceSha256: sha256(slice),
            contentKey: sha256(canonElement(node, code)),
            contextKey: sha256(contextOf(ctx, node, code)),
            // 匿名且无稳定祖先时不写 scopeKey：读时按「缺作用域证据」安全降级。
            ...(scope ? {scopeKey: sha256(scope)} : {}),
            ...(stableId ? {stableId} : {}),
          };
        }
      }
    }
  }
}

function hostTagName(opening: AstNode | undefined): string | null {
  const nameNode = opening?.name as AstNode | undefined;
  if (!nameNode || nameNode.type !== 'JSXIdentifier') return null;
  const tag = String(nameNode.name);
  return HOST_TAGS.has(tag) ? tag : null;
}

/** 元素自身字面量 `data-review-id`（表达式不算，无法静态信任）。 */
function literalReviewId(opening: AstNode): string | null {
  for (const attr of (opening.attributes as AstNode[] | undefined) ?? []) {
    if (attr.type !== 'JSXAttribute') continue;
    if (attrName(attr.name as AstNode | undefined) !== 'data-review-id') continue;
    const value = attr.value as AstNode | undefined;
    if (value && value.type === 'StringLiteral' && typeof value.value === 'string') {
      return value.value.length > 0 ? value.value : null;
    }
    return null;
  }
  return null;
}

function attrName(name: AstNode | undefined): string {
  if (!name) return '';
  if (name.type === 'JSXIdentifier') return String(name.name);
  if (name.type === 'JSXNamespacedName') {
    const ns = (name.namespace as AstNode | undefined)?.name ?? '';
    const local = (name.name as AstNode | undefined)?.name ?? '';
    return `${ns}:${local}`;
  }
  return '';
}

/** 属性规范化：字面量保真，未知表达式用原始源码切片（不做模糊折叠）。 */
function attrsCanon(opening: AstNode | undefined, code: string, excludeReviewId: boolean): string {
  const parts: string[] = [];
  for (const attr of (opening?.attributes as AstNode[] | undefined) ?? []) {
    if (attr.type === 'JSXAttribute') {
      const name = attrName(attr.name as AstNode | undefined);
      if (excludeReviewId && name === 'data-review-id') continue;
      const value = attrValueCanon(attr.value as AstNode | undefined, code);
      parts.push(value === null ? name : `${name}=${value}`);
    } else if (attr.type === 'JSXSpreadAttribute') {
      parts.push(`...${exprCanon(attr.argument as AstNode | undefined, code)}`);
    }
  }
  return parts.join(' ');
}

function attrValueCanon(value: AstNode | undefined, code: string): string | null {
  if (!value) return null; // 布尔属性
  if (value.type === 'StringLiteral') return JSON.stringify(value.value);
  if (value.type === 'JSXExpressionContainer') {
    return `{${exprCanon(value.expression as AstNode | undefined, code)}}`;
  }
  if (value.type === 'JSXElement') return canonElement(value, code);
  if (value.type === 'JSXFragment') return canonFragment(value, code);
  return rawSlice(value, code);
}

function exprCanon(expr: AstNode | undefined, code: string): string {
  if (!expr) return '';
  switch (expr.type) {
    case 'StringLiteral':
      return JSON.stringify(expr.value);
    case 'NumericLiteral':
      return String(expr.value);
    case 'BooleanLiteral':
      return String(expr.value);
    case 'NullLiteral':
      return 'null';
    case 'TemplateLiteral': {
      const quasis = (expr.quasis as AstNode[] | undefined) ?? [];
      const exprs = (expr.expressions as AstNode[] | undefined) ?? [];
      let out = '`';
      quasis.forEach((q, i) => {
        const raw = (q.value as {raw?: string} | undefined)?.raw ?? '';
        out += raw;
        if (i < exprs.length) out += `\${${exprCanon(exprs[i], code)}}`;
      });
      return `${out}\``;
    }
    default:
      return rawSlice(expr, code);
  }
}

function rawSlice(node: AstNode, code: string): string {
  if (typeof node.start !== 'number' || typeof node.end !== 'number') return '';
  return code.slice(node.start, node.end);
}

function normText(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonChild(child: AstNode, code: string): string {
  switch (child.type) {
    case 'JSXText':
      return `T${JSON.stringify(normText(child.value))}`;
    case 'JSXElement':
      return canonElement(child, code);
    case 'JSXFragment':
      return canonFragment(child, code);
    case 'JSXExpressionContainer':
      return `{${exprCanon(child.expression as AstNode | undefined, code)}}`;
    default:
      return '';
  }
}

/** 元素内容规范化：折叠格式空白、保留字面量，用于 `contentKey`。 */
function canonElement(node: AstNode, code: string): string {
  const opening = node.openingElement as AstNode | undefined;
  const nameNode = opening?.name as AstNode | undefined;
  const tag = nameNode && typeof nameNode.name === 'string' ? String(nameNode.name) : '?';
  const attrs = attrsCanon(opening, code, false);
  const open = `<${tag}${attrs ? ` ${attrs}` : ''}`;
  if (opening?.selfClosing) return `${open}/>`;
  const children = ((node.children as AstNode[] | undefined) ?? [])
    .map((c) => canonChild(c, code))
    .join('');
  return `${open}>${children}</${tag}>`;
}

function canonFragment(node: AstNode, code: string): string {
  const children = ((node.children as AstNode[] | undefined) ?? [])
    .map((c) => canonChild(c, code))
    .join('');
  return `<>${children}</>`;
}

/**
 * 局部上下文指纹：祖先宿主标签链 + 父元素规范化属性 + 兄弟元素签名。
 *
 * **不含**元素自身内容、**不含**兄弟序号、**不含** `data-review-id`。
 * 它只用于缩小候选与消歧，永不单独证明身份（见实现设计 §5.2/§5.3）。
 */
function contextOf(ctx: ScanContext, node: AstNode, code: string): string {
  const parent = ctx.parent;
  // 父签名只取标签与规范化属性，**不含父元素自身的文本**：纯行号移动 / 插入注释行
  // 可能改变父级的 JSX 文本节点，那属于格式调整而非作用域变化，不能据此把定义判成
  // 「作用域不可比」（验收后裁决 C 要求保留真实行移 / 格式调整的有效流程）。
  const parentSig =
    parent && parent.type === 'JSXElement' ? parentScopeSig(parent, code) : '';
  const siblings = parent
    ? (((parent.children as AstNode[] | undefined) ?? [])
        .filter((c) => c.type === 'JSXElement' && c !== node)
        .map((c) => elementSig(c, code))
        .sort())
    : [];
  const ancestors = ctx.ancestors.map((a) => a.tag);
  return JSON.stringify({ancestors, parent: parentSig, siblings});
}

/**
 * 稳定来源范围证据（`scopeKey`，实现设计 §5.2.1）。
 *
 * 只收**稳定**信息：项目相对文件、命名组件 / 函数作用域、稳定祖先结构
 * （宿主标签链 + 字面量 `data-review-id` / `key`）。
 *
 * **不含**行号、父元素展示属性、兄弟序号、无关兄弟签名——因此「同一父元素下
 * 新增无关兄弟」「父元素新增 `role` / 展示 `className`」不改变 `scopeKey`，
 * 未变元素不会被误报「源码已变」（第二轮裁决 G）。
 *
 * 无命名作用域且无稳定祖先时，仍产出**文件级** `scopeKey`；它只说明「同一文件」，
 * 不足以单独确认身份，由读时的候选唯一性与候选摘要决定（裁决 H 的安全降级）。
 */
function scopeOf(ctx: ScanContext, relFile: string): string | null {
  // 无命名作用域、且没有任何稳定祖先（字面量 `data-review-id` / `key`）时，
  // 只剩「同文件 + 宿主标签链」，不足以确认身份（裁决 H 的匿名作用域）。
  // 此时**不产出** scopeKey，由读时安全降级；不得用粗糙的文件级范围冒充作用域证据。
  const hasStableAncestor = ctx.ancestors.some((a) => a.stable !== null);
  if (!ctx.scope && !hasStableAncestor) return null;
  const ancestors = ctx.ancestors.map((a) => ({tag: a.tag, stable: a.stable}));
  return JSON.stringify({file: relFile, scope: ctx.scope, ancestors});
}

/**
 * 祖先的**稳定**标识：字面量 `data-review-id` 或字面量 `key`。
 *
 * 表达式（动态 id / 索引 key）不算——它们不能静态信任（裁决 D）。
 */
function stableAncestorOf(opening: AstNode | undefined): string | null {
  if (!opening) return null;
  const reviewId = literalStringAttr(opening, 'data-review-id');
  if (reviewId) return `data-review-id=${reviewId}`;
  const key = literalKeyAttr(opening);
  if (key) return `key=${key}`;
  return null;
}

/** 字面量字符串属性（表达式不算）。 */
function literalStringAttr(opening: AstNode, name: string): string | null {
  for (const attr of (opening.attributes as AstNode[] | undefined) ?? []) {
    if (attr.type !== 'JSXAttribute') continue;
    if (attrName(attr.name as AstNode | undefined) !== name) continue;
    const value = attr.value as AstNode | undefined;
    if (value && value.type === 'StringLiteral' && typeof value.value === 'string') {
      return value.value.length > 0 ? value.value : null;
    }
    return null;
  }
  return null;
}

/** 字面量 `key`：字符串或数字字面量；表达式不算。 */
function literalKeyAttr(opening: AstNode): string | null {
  for (const attr of (opening.attributes as AstNode[] | undefined) ?? []) {
    if (attr.type !== 'JSXAttribute') continue;
    if (attrName(attr.name as AstNode | undefined) !== 'key') continue;
    const value = attr.value as AstNode | undefined;
    if (value && value.type === 'StringLiteral' && typeof value.value === 'string') {
      return value.value.length > 0 ? value.value : null;
    }
    if (value && value.type === 'JSXExpressionContainer') {
      const expr = value.expression as AstNode | undefined;
      if (expr && (expr.type === 'StringLiteral' || expr.type === 'NumericLiteral')) {
        const raw = String(expr.value ?? '');
        return raw.length > 0 ? raw : null;
      }
    }
    return null;
  }
  return null;
}

/**
 * 父元素的**作用域签名**：标签 + 规范化属性（含自身 `data-review-id`），不含文本。
 *
 * 文本只是排版内容，行移 / 插入注释会让父级 JSX 文本变化；把它算进上下文会让
 * 真实的「行号移动、定义未变」被判成作用域不可比。兄弟签名仍用完整 `elementSig`。
 */
function parentScopeSig(el: AstNode, code: string): string {
  const opening = el.openingElement as AstNode | undefined;
  const nameNode = opening?.name as AstNode | undefined;
  const tag = nameNode && typeof nameNode.name === 'string' ? String(nameNode.name) : '?';
  // 与兄弟签名一致地排除 `data-review-id`：祖先共享 id 只能缩小范围，不作身份证据。
  const attrs = attrsCanon(opening, code, true);
  return `<${tag}${attrs ? ` ${attrs}` : ''}>`;
}

function elementSig(el: AstNode, code: string): string {
  const opening = el.openingElement as AstNode | undefined;
  const nameNode = opening?.name as AstNode | undefined;
  const tag = nameNode && typeof nameNode.name === 'string' ? String(nameNode.name) : '?';
  const attrs = attrsCanon(opening, code, true);
  const text = ((el.children as AstNode[] | undefined) ?? [])
    .filter((c) => c.type === 'JSXText')
    .map((c) => normText(c.value))
    .filter((t) => t.length > 0)
    .join(' ');
  return `<${tag}${attrs ? ` ${attrs}` : ''}>${text}`;
}

/** 字节偏移 → 1-based 行列（列按 UTF-16 code unit 计，与 esbuild 一致）。 */export function offsetToLineColumn(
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
    // 安全兼容 v1 与 v2（验收后裁决 E）：两者都接受；畸形对象一律返回 null，
    // 不抛错、不把半成品当成可用。根必须是对象、版本必须是 1 或 2、
    // `definitions` 必须是非 null 的非数组对象。
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const version = record.version;
    if (version !== 1 && version !== 2) return null;
    const definitions = record.definitions;
    if (!definitions || typeof definitions !== 'object' || Array.isArray(definitions)) {
      return null;
    }
    return parsed as JsxManifest;
  } catch {
    return null;
  }
}
