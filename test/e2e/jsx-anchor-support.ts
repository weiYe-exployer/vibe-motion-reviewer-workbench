/** JSX 精确标注（fingerprint.jsxAnchor）的测试侧读取层。
 *
 * 为什么单独一层：`jsxAnchor` 的具体字段名以开发回执为准（本任务期间接口仍在
 * 收敛：审计后改为「可选 fingerprint.jsxAnchor 与原标注一起写入 feedback.json，
 * feedback.md 投影，无 sidecar」）。这里只做**宽容读取**——同时接受
 *   - `fingerprint.jsxAnchor` 扁平形状（file/start/end/sourceSha256/instance）
 *   - `fingerprint.jsxAnchor.definition` 嵌套形状（计划书 §3.5 的 sidecar 形状）
 *   - 退路：DOM 属性 `fingerprint.attributes['data-vibe-src']`（`file:line:col`）
 *     + `attributes['data-vibe-key']`（实例线索）
 *
 * 断言只依赖语义（路径、起止、源码哈希、实例），不依赖键名拼写；
 * 开发回执到达后，只需收紧本文件的读取优先级，用例不用改。
 */

import fs from 'node:fs';

export type Point = {line: number; column: number | null};

export type AnchorView = {
  /** 原始对象，便于失败信息里打印完整形状。 */
  raw: unknown;
  file: string | null;
  tagName: string | null;
  start: Point | null;
  end: Point | null;
  /** 元素源码切片的 sha256（十六进制）。 */
  sourceSha256: string | null;
  instanceKind: string | null;
  instanceValue: string | null;
  /** 是否来自 fingerprint.jsxAnchor（false = 仅从 data-vibe-src 退路解析）。 */
  fromJsxAnchor: boolean;
};

type Dict = Record<string, any>;

function asDict(value: unknown): Dict | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function point(value: unknown, fallbackLine?: unknown, fallbackColumn?: unknown): Point | null {
  const dict = asDict(value);
  if (dict) {
    const line = num(dict.line) ?? num(dict.lineNumber) ?? num(dict.startLine);
    if (line === null) return null;
    return {line, column: num(dict.column) ?? num(dict.columnNumber) ?? null};
  }
  const line = num(fallbackLine);
  if (line === null) return null;
  return {line, column: num(fallbackColumn)};
}

/**
 * 读取一条 note 的 JSX 精确锚点；读不到返回 null（= 容器锚点 / 旧数据）。
 *
 * 返回 null 是合法状态（旧反馈、整帧意见、非项目内元素），
 * 调用方按用例语义决定 null 是否算失败。
 */
export function readAnchor(note: unknown): AnchorView | null {
  const fp = asDict(asDict(note)?.fingerprint);
  if (!fp) return null;

  const anchor = asDict(fp.jsxAnchor);
  if (anchor) {
    const def = asDict(anchor.definition) ?? anchor;
    const instance = asDict(anchor.instance) ?? asDict(def.instance);
    return {
      raw: anchor,
      file: str(def.file) ?? str(def.path),
      tagName: str(def.tagName) ?? str(def.tag),
      start: point(def.start, def.startLine, def.startColumn) ?? point({line: def.line, column: def.column}),
      end: point(def.end, def.endLine, def.endColumn),
      sourceSha256:
        str(def.sourceSha256) ?? str(def.sha256) ?? str(def.sourceHash) ?? str(def.hash),
      instanceKind:
        str(instance?.kind) ?? str(anchor.instanceKind) ?? str(def.instanceKind),
      instanceValue:
        str(instance?.value) ??
        str(anchor.instanceValue) ??
        str(def.instanceValue) ??
        str(asDict(fp.attributes)?.['data-vibe-key']),
      fromJsxAnchor: true,
    };
  }

  // 退路：shim 注入的 DOM 属性（`src/Act2.tsx:31:9`）。
  const attributes = asDict(fp.attributes) ?? {};
  const src = str(attributes['data-vibe-src']);
  if (!src) return null;
  const match = /^(.+?):(\d+):(\d+)$/.exec(src);
  if (!match) return null;
  return {
    raw: src,
    file: match[1],
    tagName: str(fp.tagName),
    start: {line: Number(match[2]), column: Number(match[3])},
    end: null,
    sourceSha256: null,
    instanceKind: attributes['data-vibe-key'] ? 'react-key' : null,
    instanceValue: str(attributes['data-vibe-key']),
    fromJsxAnchor: false,
  };
}

/** 一条 note 是否带「精确 JSX」锚点（任一来源）。 */
export function hasPreciseAnchor(note: unknown): boolean {
  return readAnchor(note) !== null;
}

/**
 * 从被审源码里定位「齿」那个 `<rect>` 的起点（1-based 行/列）。
 *
 * 不引 AST：在 `teeth.map(` 之后找第一个 `<rect`，只读文本、不写文件。
 * 找不到返回 null，由用例给出可读失败信息。
 */
export function findToothRectStart(sourceFile: string): Point | null {
  const text = fs.readFileSync(sourceFile, 'utf8');
  const mapIndex = text.indexOf('teeth.map(');
  if (mapIndex < 0) return null;
  const rectIndex = text.indexOf('<rect', mapIndex);
  if (rectIndex < 0) return null;
  const before = text.slice(0, rectIndex);
  const line = before.split('\n').length;
  const lastNewline = before.lastIndexOf('\n');
  const column = rectIndex - lastNewline; // 1-based
  return {line, column};
}
