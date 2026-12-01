/** feedback.md 渲染：纯函数、幂等、无时间戳（R6.3 / MD-01..08）。
 *
 * 输出只依赖输入：不读时钟、不用随机数、不依赖 Map 迭代序。
 */

import type {JsxAnchor, Note} from './types.ts';
import type {Timeline} from './frame-anchor.ts';
import {deriveAnchor} from './frame-anchor.ts';

/** `mm:ss.ff`，ff 为帧（5084 @30fps → '02:49.14'）。 */
export function formatTimecode(frame: number, fps: number): string {
  const safeFps = fps > 0 ? fps : 30;
  const totalSeconds = Math.floor(frame / safeFps);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  const f = Math.floor(frame % safeFps);
  return `${pad2(m)}:${pad2(s)}.${pad2(f)}`;
}

/** 行内文本转义：`|` 破坏表格结构，换行需要 `<br>`（MD-05）。 */
export function escapeMdInline(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');
}

export type RenderOptions = {
  /** 按合成 ID 提供该合成的时间轴桶，用于分组顺序与 fps。 */
  timelines?: Record<string, Timeline | null>;
  /** 无时间轴时的兜底帧率，缺省 30。 */
  defaultFps?: number;
  /** 为 true 时在首行输出 srcHash 注释（供 JSON/MD 自愈比对，保持幂等）。 */
  srcHash?: string;
};

const SRC_HASH_PREFIX = '<!-- vibe-review src=';

type Group = {
  compositionId: string;
  shotId: string;
  notes: Note[];
  compositionOrder: number;
  shotOrder: number;
  minFrame: number;
};

/**
 * 渲染人读版 Markdown。
 *
 * - 按 `(compositionId, shotId)` 分组：同名镜头在不同合成下分别成组，
 *   标题带合成 ID，避免主片与分幕合成的 `S11` 混为一谈。
 * - 组内按 `absoluteFrame` 升序，同帧按 `id` 升序。
 * - 组顺序：先按合成在 `timelines` 中的出现顺序（无则按组内最小帧），
 *   合成内再按镜头表顺序；合成级锚点组排在其合成末尾。
 * - `fingerprint === null` 标注「整帧」，不渲染元素描述与包围盒。
 */
export function renderFeedbackMd(
  notes: readonly Note[],
  options: RenderOptions = {},
): string {
  const lines: string[] = [];
  if (options.srcHash) {
    lines.push(`${SRC_HASH_PREFIX}${options.srcHash} -->`);
  }
  lines.push('# 审阅意见', '');
  if (notes.length === 0) {
    lines.push('暂无意见。', '');
    return lines.join('\n');
  }

  lines.push(`> 共 ${notes.length} 条意见。`, '');

  for (const group of groupNotes(notes, options)) {
    lines.push(
      `## ${group.compositionId} · ${group.shotId} · ${group.notes.length} 条`,
      '',
    );
    group.notes.forEach((note, index) => {
      lines.push(...renderNote(note, index + 1, options));
      lines.push('');
    });
  }

  return lines.join('\n');
}

function groupNotes(notes: readonly Note[], options: RenderOptions): Group[] {
  const byKey = new Map<string, {compositionId: string; shotId: string; notes: Note[]}>();
  for (const note of notes) {
    const compositionId = note.compositionId;
    const shotId = effectiveShotId(note, options);
    const key = `${compositionId}\u0000${shotId}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.notes.push(note);
    else byKey.set(key, {compositionId, shotId, notes: [note]});
  }

  const groups: Group[] = [];
  for (const {compositionId, shotId, notes: bucket} of byKey.values()) {
    const sorted = [...bucket].sort(
      (a, b) => a.frameAnchor.absoluteFrame - b.frameAnchor.absoluteFrame || cmp(a.id, b.id),
    );
    groups.push({
      compositionId,
      shotId,
      notes: sorted,
      compositionOrder: compositionOrder(compositionId, options),
      shotOrder: shotOrder(shotId, compositionId, options),
      minFrame: sorted[0].frameAnchor.absoluteFrame,
    });
  }

  groups.sort(
    (a, b) =>
      a.compositionOrder - b.compositionOrder ||
      // 无时间轴时按合成 ID 字典序，保证新增意见不会重排已有分组（幂等且稳定）。
      cmp(a.compositionId, b.compositionId) ||
      a.shotOrder - b.shotOrder ||
      a.minFrame - b.minFrame ||
      cmp(a.shotId, b.shotId),
  );
  return groups;
}

/**
 * 分组用的镜头 ID。
 *
 * 有该合成的时间轴时，按**绝对帧在当前表中实际所属的镜头**分组——
 * 这样镜头改名/重排后 MD 会跟着变（F1），而不是永远停在旧名字上。
 * 找不到（表里没有任何镜头覆盖该帧）时退回存储值，原锚点在正文里照常展示。
 */
function effectiveShotId(note: Note, options: RenderOptions): string {
  const table = options.timelines?.[note.compositionId];
  if (!table) return note.frameAnchor.shotId;
  const {absoluteFrame} = note.frameAnchor;
  const covering = table.shots.find(
    (shot) => absoluteFrame >= shot.start && absoluteFrame < shot.start + shot.durationInFrames,
  );
  return covering ? covering.shotId : note.frameAnchor.shotId;
}

/** 合成顺序：`timelines` 里给出的顺序优先，其余按字典序兜底（保持幂等）。 */
function compositionOrder(compositionId: string, options: RenderOptions): number {
  const keys = options.timelines ? Object.keys(options.timelines) : [];
  const index = keys.indexOf(compositionId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function shotOrder(shotId: string, compositionId: string, options: RenderOptions): number {
  // 合成级锚点（shotId === compositionId）没有镜头顺序，排在各组最后。
  if (shotId === compositionId) return Number.MAX_SAFE_INTEGER;
  const timeline = options.timelines?.[compositionId];
  if (!timeline) return Number.MAX_SAFE_INTEGER;
  const index = timeline.shots.findIndex((shot) => shot.shotId === shotId);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function renderNote(note: Note, ordinal: number, options: RenderOptions): string[] {
  const fps = fpsFor(note, options);
  const lines: string[] = [];
  lines.push(
    `### ${ordinal}. [${note.severity}][${note.category}] ${escapeMdInline(firstLine(note.text))}`,
  );
  lines.push(
    `- 帧：${note.frameAnchor.absoluteFrame}（${formatTimecode(note.frameAnchor.absoluteFrame, fps)}）`,
  );
  lines.push(`- 状态：${note.status}`);
  lines.push(`- ID：\`${note.id}\``);

  const fp = note.fingerprint;
  if (!fp) {
    lines.push('- 元素：整帧');
  } else {
    if (fp.sourceLocation) {
      const {file, line, column} = fp.sourceLocation;
      lines.push(`- 源码位置：\`${file}:${line}:${column}\``);
    }
    lines.push(`- 元素：${describeElement(fp)}`);
    // 精确 JSX 定义：**从 JSON 派生**，不是另写一份。同一份数据两条出口。
    const jsxLine = describeJsxAnchor(fp.jsxAnchor);
    if (jsxLine) lines.push(jsxLine);
    if (fp.text !== null && fp.text !== '') {
      lines.push(`- 文本：「${escapeMdInline(fp.text)}」`);
    }
    lines.push(`- CSS 路径：\`${fp.cssPath}\``);
    lines.push(
      `- 包围盒：x=${fp.bbox.x} y=${fp.bbox.y} width=${fp.bbox.width} height=${fp.bbox.height}`,
    );
  }

  const review = describeAnchorStatus(note, options);
  if (review) {
    lines.push(review);
  } else if (note.frameAnchor.shotId === note.compositionId) {
    lines.push('- 锚定：合成级（该帧不属于任何镜头）');
  }

  lines.push(`- 意见：${escapeMdInline(note.text)}`);
  if (note.agentReply !== null) {
    lines.push(`- Agent 回复：${escapeMdInline(note.agentReply)}`);
  }
  return lines;
}

/**
 * 有该合成的时间轴时，渲染派生的锚定状态。
 *
 * 这一步让 MD 投影**依赖时间轴**：镜头被删/改名、幕表变化、表被移除都会改变输出，
 * 从而 `healMarkdown` 的整份比对能发现并重渲染（而不是只看 JSON hash）。
 * 只做展示，**不改写** note 的存储锚点（R5.2「原值必须保留展示」）。
 */
function describeAnchorStatus(note: Note, options: RenderOptions): string | null {
  if (!options.timelines) return null;
  if (!(note.compositionId in options.timelines)) return null;

  const table = options.timelines[note.compositionId];
  const {outcome, derived} = deriveAnchor({
    stored: note.frameAnchor,
    compositionId: note.compositionId,
    table,
  });

  switch (outcome) {
    case 'exact':
      if (
        derived.shotId === note.frameAnchor.shotId &&
        derived.shotRelativeFrame === note.frameAnchor.shotRelativeFrame &&
        derived.actId === note.frameAnchor.actId &&
        derived.actRelativeFrame === note.frameAnchor.actRelativeFrame
      ) {
        return null;
      }
      return `- 锚定：镜头内第 ${derived.shotRelativeFrame} 帧${
        derived.actId === null ? '' : `，第 ${derived.actId} 幕内第 ${derived.actRelativeFrame} 帧`
      }`;
    case 'shot-missing':
      return `- 锚定：**需人工复核** —— 原镜头 \`${note.frameAnchor.shotId}\` 已不在当前时间轴（绝对帧 ${note.frameAnchor.absoluteFrame} 保留）`;
    case 'frame-outside-shot':
      return `- 锚定：**需人工复核** —— 绝对帧 ${note.frameAnchor.absoluteFrame} 已不在原镜头 \`${note.frameAnchor.shotId}\` 内（原值保留）`;
    case 'table-absent-for-real-anchor':
      return `- 锚定：**需人工复核** —— 该合成的时间轴缺失，无法核实镜头 \`${note.frameAnchor.shotId}\`（绝对帧 ${note.frameAnchor.absoluteFrame} 保留）`;
    case 'table-invalid':
      return '- 锚定：**需人工复核** —— 该合成的时间轴无效，无法核实';
    case 'adoptable':
      return '- 锚定：可采纳新镜头表（当前为合成级锚定，需显式采纳）';
    case 'frame-in-gap':
      return '- 锚定：合成级（该帧在当前时间轴中不属于任何镜头）';
    case 'composition-level':
      return '- 锚定：合成级（创建时无镜头表）';
    default:
      return null;
  }
}

function describeElement(fp: NonNullable<Note['fingerprint']>): string {
  const parts = [`\`${fp.tagName}\``];
  for (const key of ['fill', 'stroke', 'src', 'class']) {
    const value = fp.attributes[key];
    if (value) parts.push(`${key} \`${escapeMdInline(value)}\``);
  }
  return parts.join(' · ');
}

/**
 * 精确 JSX 定义的人读行（从 `fingerprint.jsxAnchor` 派生）。
 *
 * 输出**项目相对文件 + 精确范围 + 实例线索**；实例不稳定时显式标注重排风险，
 * 避免「看起来精确、其实重排后对不上」。旧 note 无此字段 → 返回 null，不输出任何行。
 */
function describeJsxAnchor(anchor: JsxAnchor | null | undefined): string | null {
  if (!anchor || anchor.precision !== 'element') return null;
  const location = `${anchor.file}:${anchor.start.line}:${anchor.start.column}`;
  const range = `${anchor.start.line}:${anchor.start.column}–${anchor.end.line}:${anchor.end.column}`;
  const parts = [`- JSX 定义：\`${escapeMdInline(location)}\``, `范围 \`${range}\``, `\`${anchor.tagName}\``];
  if (anchor.instance) {
    const risk = anchor.instanceRisk === 'reorder' ? '（重排后可能失效）' : '';
    parts.push(`实例 \`${anchor.instance.kind}=${escapeMdInline(anchor.instance.value)}\`${risk}`);
  }
  return parts.join(' · ');
}

function firstLine(text: string): string {
  const line = text.split(/\r\n|\r|\n/, 1)[0] ?? '';
  return line.length > 0 ? line : '（无标题）';
}

function fpsFor(note: Note, options: RenderOptions): number {
  const timelineFps = options.timelines?.[note.compositionId]?.fps;
  if (typeof timelineFps === 'number' && timelineFps > 0) return timelineFps;
  if (typeof options.defaultFps === 'number' && options.defaultFps > 0) {
    return options.defaultFps;
  }
  return 30;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
