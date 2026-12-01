/** 输入与状态校验：纯函数，返回结果对象而不抛错（R6.5 / Q3 / Q14 / §7A.3）。
 *
 * 所有校验器都返回 `{ok:true, value}` 或 `{ok:false, issues}`，
 * 便于 HTTP 层直接映射成 400 与可读错误，也便于测试断言路径。
 */

import type {
  ElementFingerprint,
  FrameAnchor,
  JsxAnchor,
  JsxAnchorInput,
  JsxAnchorInstance,
  Note,
  NoteCategory,
  NoteInput,
  NoteSeverity,
  NoteStatus,
} from './types.ts';
import type {Act, Shot, Timeline, TimelineFile} from './frame-anchor.ts';
import {isSafeProjectRelative} from './jsx-manifest.ts';

export const NOTE_STATUSES: readonly NoteStatus[] = [
  'open',
  'fixed',
  'verified',
  'rejected',
];

export const NOTE_CATEGORIES: readonly NoteCategory[] = [
  'layout',
  'copy',
  'color',
  'motion',
  'timing',
  'other',
];

export const NOTE_SEVERITIES: readonly NoteSeverity[] = ['blocker', 'normal', 'nit'];

/**
 * 状态机（按 REQUIREMENTS R6.4 逐字收紧，补充 2 §7 裁决）：
 * `open → fixed → verified | rejected`，保留 `fixed → rejected`；
 * `verified` / `rejected` 为终态，不回退。删除不受状态限制（不在此表内）。
 */
export const STATUS_TRANSITIONS: Readonly<Record<NoteStatus, readonly NoteStatus[]>> = {
  open: ['fixed'],
  fixed: ['verified', 'rejected'],
  verified: [],
  rejected: [],
};

export type ValidationIssue = {path: string; message: string};

export type ValidationResult<T> =
  | {ok: true; value: T}
  | {ok: false; issues: ValidationIssue[]};

export function isNoteStatus(v: unknown): v is NoteStatus {
  return typeof v === 'string' && (NOTE_STATUSES as readonly string[]).includes(v);
}

export function isNoteCategory(v: unknown): v is NoteCategory {
  return typeof v === 'string' && (NOTE_CATEGORIES as readonly string[]).includes(v);
}

export function isNoteSeverity(v: unknown): v is NoteSeverity {
  return typeof v === 'string' && (NOTE_SEVERITIES as readonly string[]).includes(v);
}

/** 同值视为合法 no-op：只改文本、不改状态时不应被状态机拒绝。 */
export function canTransition(from: NoteStatus, to: NoteStatus): boolean {
  if (from === to) return true;
  return STATUS_TRANSITIONS[from].includes(to);
}

export function validateStatusTransition(
  from: NoteStatus,
  to: NoteStatus,
): ValidationResult<NoteStatus> {
  if (!isNoteStatus(from)) {
    return fail('status', `未知的当前状态：${String(from)}`);
  }
  if (!isNoteStatus(to)) {
    return fail('status', `未知的目标状态：${String(to)}`);
  }
  if (!canTransition(from, to)) {
    return fail('status', `不允许的状态转换：${from} → ${to}`);
  }
  return {ok: true, value: to};
}

export function validateFrameAnchor(v: unknown): ValidationResult<FrameAnchor> {
  if (!isRecord(v)) return fail('frameAnchor', '必须是对象');
  const issues: ValidationIssue[] = [];

  const absoluteFrame = v.absoluteFrame;
  if (!isNonNegativeInt(absoluteFrame)) {
    issues.push({path: 'frameAnchor.absoluteFrame', message: '必须是非负整数'});
  }

  const shotId = v.shotId;
  if (typeof shotId !== 'string' || shotId.length === 0) {
    issues.push({path: 'frameAnchor.shotId', message: '必须是非空字符串'});
  }

  const shotRelativeFrame = v.shotRelativeFrame;
  if (!isNonNegativeInt(shotRelativeFrame)) {
    issues.push({path: 'frameAnchor.shotRelativeFrame', message: '必须是非负整数'});
  }

  const actId = v.actId;
  if (actId !== null && !isNonNegativeInt(actId)) {
    issues.push({path: 'frameAnchor.actId', message: '必须是非负整数或 null'});
  }

  const actRelativeFrame = v.actRelativeFrame;
  if (actRelativeFrame !== null && !isNonNegativeInt(actRelativeFrame)) {
    issues.push({path: 'frameAnchor.actRelativeFrame', message: '必须是非负整数或 null'});
  }

  if (issues.length > 0) return {ok: false, issues};
  return {
    ok: true,
    value: {
      absoluteFrame: absoluteFrame as number,
      shotId: shotId as string,
      shotRelativeFrame: shotRelativeFrame as number,
      actId: actId as number | null,
      actRelativeFrame: actRelativeFrame as number | null,
    },
  };
}

export function validateElementFingerprint(
  v: unknown,
): ValidationResult<ElementFingerprint> {
  if (!isRecord(v)) return fail('fingerprint', '必须是对象或 null');
  const issues: ValidationIssue[] = [];

  const tagName = v.tagName;
  if (typeof tagName !== 'string' || tagName.length === 0) {
    issues.push({path: 'fingerprint.tagName', message: '必须是非空字符串'});
  }

  const text = v.text;
  if (text !== null && typeof text !== 'string') {
    issues.push({path: 'fingerprint.text', message: '必须是字符串或 null'});
  }

  const attributes = v.attributes;
  if (!isRecord(attributes)) {
    issues.push({path: 'fingerprint.attributes', message: '必须是对象'});
  } else {
    for (const [key, value] of Object.entries(attributes)) {
      if (typeof value !== 'string') {
        issues.push({
          path: `fingerprint.attributes.${key}`,
          message: '属性值必须是字符串',
        });
      }
    }
  }

  const cssPath = v.cssPath;
  if (typeof cssPath !== 'string') {
    issues.push({path: 'fingerprint.cssPath', message: '必须是字符串'});
  }

  const bbox = v.bbox;
  if (!isRecord(bbox)) {
    issues.push({path: 'fingerprint.bbox', message: '必须是对象'});
  } else {
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      if (!isFiniteNumber(bbox[key])) {
        issues.push({path: `fingerprint.bbox.${key}`, message: '必须是有限数字'});
      }
    }
  }

  const sourceLocation = v.sourceLocation;
  if (sourceLocation !== null) {
    if (!isRecord(sourceLocation)) {
      issues.push({path: 'fingerprint.sourceLocation', message: '必须是对象或 null'});
    } else {
      if (typeof sourceLocation.file !== 'string' || sourceLocation.file.length === 0) {
        issues.push({
          path: 'fingerprint.sourceLocation.file',
          message: '必须是非空字符串',
        });
      }
      if (!isNonNegativeInt(sourceLocation.line)) {
        issues.push({
          path: 'fingerprint.sourceLocation.line',
          message: '必须是非负整数',
        });
      }
      if (!isNonNegativeInt(sourceLocation.column)) {
        issues.push({
          path: 'fingerprint.sourceLocation.column',
          message: '必须是非负整数',
        });
      }
    }
  }

  const dataReviewId = v.dataReviewId;
  if (dataReviewId !== null && typeof dataReviewId !== 'string') {
    issues.push({path: 'fingerprint.dataReviewId', message: '必须是字符串或 null'});
  }

  // jsxAnchor 是**可选**字段，三态都要保真：
  //  - 缺失        → 读回也缺失（旧 note 的 JSON 字节不被污染）；
  //  - 显式 null   → 读回 null（调用方明确表示「无精确锚点」）；
  //  - 对象        → 校验后原样保留。
  let jsxAnchor: JsxAnchor | null = null;
  const jsxAnchorPresent = 'jsxAnchor' in v && v.jsxAnchor !== undefined;
  if (jsxAnchorPresent && v.jsxAnchor !== null) {
    const anchor = validateJsxAnchor(v.jsxAnchor);
    if (!anchor.ok) issues.push(...anchor.issues);
    else jsxAnchor = anchor.value;
  }

  if (issues.length > 0) return {ok: false, issues};
  const value: ElementFingerprint = {
    tagName: tagName as string,
    text: (text ?? null) as string | null,
    attributes: {...(attributes as Record<string, string>)},
    cssPath: cssPath as string,
    bbox: {
      x: (bbox as Record<string, number>).x,
      y: (bbox as Record<string, number>).y,
      width: (bbox as Record<string, number>).width,
      height: (bbox as Record<string, number>).height,
    },
    sourceLocation: sourceLocation
      ? {
          file: (sourceLocation as Record<string, string>).file,
          line: (sourceLocation as Record<string, number>).line,
          column: (sourceLocation as Record<string, number>).column,
        }
      : null,
    dataReviewId: (dataReviewId ?? null) as string | null,
  };
  // 三态保真：缺失不写键；显式 null 写 null；对象写对象。
  if (jsxAnchor) value.jsxAnchor = jsxAnchor;
  else if (jsxAnchorPresent) value.jsxAnchor = null;
  return {ok: true, value};
}

/**
 * `fingerprint.jsxAnchor` 校验（可选字段）。
 *
 * 读写往返：字段在 → 原样保留；字段缺 → 不补默认值（保持旧文件字节语义）。
 */
export function validateJsxAnchor(v: unknown): ValidationResult<JsxAnchor> {
  if (!isRecord(v)) return fail('fingerprint.jsxAnchor', '必须是对象');
  const issues: ValidationIssue[] = [];

  const definitionId = v.definitionId;
  if (typeof definitionId !== 'string' || definitionId.length === 0) {
    issues.push({path: 'fingerprint.jsxAnchor.definitionId', message: '必须是非空字符串'});
  }

  const file = v.file;
  if (typeof file !== 'string' || !isSafeProjectRelative(file)) {
    issues.push({
      path: 'fingerprint.jsxAnchor.file',
      message: '必须是项目相对路径（不含绝对路径 / .. / node_modules / 反斜杠）',
    });
  }

  const tagName = v.tagName;
  if (typeof tagName !== 'string' || tagName.length === 0) {
    issues.push({path: 'fingerprint.jsxAnchor.tagName', message: '必须是非空字符串'});
  }

  for (const key of ['start', 'end'] as const) {
    const point = v[key];
    if (!isRecord(point)) {
      issues.push({path: `fingerprint.jsxAnchor.${key}`, message: '必须是对象'});
      continue;
    }
    if (!isNonNegativeInt(point.line) || (point.line as number) < 1) {
      issues.push({path: `fingerprint.jsxAnchor.${key}.line`, message: '必须是 >=1 的整数'});
    }
    if (!isNonNegativeInt(point.column) || (point.column as number) < 1) {
      issues.push({path: `fingerprint.jsxAnchor.${key}.column`, message: '必须是 >=1 的整数'});
    }
  }

  const sourceSha256 = v.sourceSha256;
  if (typeof sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sourceSha256)) {
    issues.push({
      path: 'fingerprint.jsxAnchor.sourceSha256',
      message: '必须是 64 位小写十六进制 sha256',
    });
  }

  let instance: JsxAnchorInstance | null = null;
  if (v.instance !== null && v.instance !== undefined) {
    const inst = validateJsxInstance(v.instance);
    if (!inst.ok) issues.push(...inst.issues);
    else instance = inst.value;
  }

  const instanceRisk = v.instanceRisk;
  if (instanceRisk !== 'none' && instanceRisk !== 'reorder') {
    issues.push({
      path: 'fingerprint.jsxAnchor.instanceRisk',
      message: '必须是 none / reorder 之一',
    });
  }

  const precision = v.precision;
  if (precision !== 'element' && precision !== 'container') {
    issues.push({
      path: 'fingerprint.jsxAnchor.precision',
      message: '必须是 element / container 之一',
    });
  }

  if (issues.length > 0) return {ok: false, issues};
  return {
    ok: true,
    value: {
      definitionId: definitionId as string,
      file: file as string,
      tagName: tagName as string,
      start: {
        line: (v.start as Record<string, number>).line,
        column: (v.start as Record<string, number>).column,
      },
      end: {
        line: (v.end as Record<string, number>).line,
        column: (v.end as Record<string, number>).column,
      },
      sourceSha256: sourceSha256 as string,
      instance,
      instanceRisk: instanceRisk as 'none' | 'reorder',
      precision: precision as 'element' | 'container',
    },
  };
}

function validateJsxInstance(v: unknown): ValidationResult<JsxAnchorInstance> {
  if (!isRecord(v)) return fail('fingerprint.jsxAnchor.instance', '必须是对象或 null');
  const kind = v.kind;
  if (kind !== 'data-review-id' && kind !== 'react-key' && kind !== 'css-path') {
    return fail(
      'fingerprint.jsxAnchor.instance.kind',
      '必须是 data-review-id / react-key / css-path 之一',
    );
  }
  const value = v.value;
  if (typeof value !== 'string' || value.length === 0) {
    return fail('fingerprint.jsxAnchor.instance.value', '必须是非空字符串');
  }
  return {ok: true, value: {kind, value}};
}

/**
 * POST 输入校验。
 *
 * - 未知字段忽略（不报错、不落盘）。
 * - 必填：`compositionId`、`frameAnchor`、`fingerprint`（字段必须在，可为 null）、
 *   `category`、`text`、`severity`。
 * - `id` 缺省 / `status` 缺省由调用方补齐（本函数不生成 id、不打时间戳）。
 */
export function validateNoteInput(v: unknown): ValidationResult<NoteInput> {
  if (!isRecord(v)) return fail('body', '必须是 JSON 对象');
  const issues: ValidationIssue[] = [];

  const compositionId = v.compositionId;
  if (typeof compositionId !== 'string' || compositionId.length === 0) {
    issues.push({path: 'compositionId', message: '必须是非空字符串'});
  }

  const anchor = validateFrameAnchor(v.frameAnchor);
  if (!anchor.ok) issues.push(...anchor.issues);

  let fingerprint: ElementFingerprint | null = null;
  if (!('fingerprint' in v)) {
    issues.push({path: 'fingerprint', message: '字段缺失（整帧意见请显式传 null）'});
  } else if (v.fingerprint !== null) {
    const fp = validateElementFingerprint(v.fingerprint);
    if (!fp.ok) issues.push(...fp.issues);
    else fingerprint = fp.value;
  }

  const category = v.category;
  if (!isNoteCategory(category)) {
    issues.push({
      path: 'category',
      message: `必须是 ${NOTE_CATEGORIES.join(' / ')} 之一`,
    });
  }

  const text = v.text;
  if (typeof text !== 'string') {
    issues.push({path: 'text', message: '必须是字符串'});
  }

  const severity = v.severity;
  if (!isNoteSeverity(severity)) {
    issues.push({
      path: 'severity',
      message: `必须是 ${NOTE_SEVERITIES.join(' / ')} 之一`,
    });
  }

  const id = v.id;
  if (id !== undefined && (typeof id !== 'string' || id.length === 0)) {
    issues.push({path: 'id', message: '若提供必须是非空字符串'});
  }

  const status = v.status;
  if (status !== undefined && !isNoteStatus(status)) {
    issues.push({path: 'status', message: `必须是 ${NOTE_STATUSES.join(' / ')} 之一`});
  }

  const agentReply = v.agentReply;
  if (agentReply !== undefined && agentReply !== null && typeof agentReply !== 'string') {
    issues.push({path: 'agentReply', message: '必须是字符串或 null'});
  }

  // 客户端只提交定义引用；文件/范围/哈希由服务端按 manifest 解析。
  let jsxAnchorInput: JsxAnchorInput | null = null;
  if (v.jsxAnchorInput !== undefined && v.jsxAnchorInput !== null) {
    const jai = validateJsxAnchorInput(v.jsxAnchorInput);
    if (!jai.ok) issues.push(...jai.issues);
    else jsxAnchorInput = jai.value;
  }

  if (issues.length > 0) return {ok: false, issues};

  const value: NoteInput = {
    compositionId: compositionId as string,
    frameAnchor: (anchor as {ok: true; value: FrameAnchor}).value,
    fingerprint,
    category: category as NoteCategory,
    text: text as string,
    severity: severity as NoteSeverity,
  };
  if (typeof id === 'string') value.id = id;
  if (isNoteStatus(status)) value.status = status;
  if (agentReply === null || typeof agentReply === 'string') {
    value.agentReply = agentReply;
  }
  if (jsxAnchorInput) value.jsxAnchorInput = jsxAnchorInput;
  return {ok: true, value};
}

/** `NoteInput.jsxAnchorInput`：只接受定义 ID 与实例线索。 */
export function validateJsxAnchorInput(v: unknown): ValidationResult<JsxAnchorInput> {
  if (!isRecord(v)) return fail('jsxAnchorInput', '必须是对象');
  const issues: ValidationIssue[] = [];
  const definitionId = v.definitionId;
  if (typeof definitionId !== 'string' || definitionId.length === 0) {
    issues.push({path: 'jsxAnchorInput.definitionId', message: '必须是非空字符串'});
  } else if (definitionId.length > 4096) {
    issues.push({path: 'jsxAnchorInput.definitionId', message: '过长'});
  }
  let instance: JsxAnchorInstance | null = null;
  if (v.instance !== undefined && v.instance !== null) {
    const inst = validateJsxInstance(v.instance);
    if (!inst.ok) {
      // 实例线索不合法时按「没有线索」降级，而不是整条拒绝——
      // 定义本身仍可用，只是实例不可区分（UI 会提示）。
      instance = null;
    } else instance = inst.value;
  }
  if (issues.length > 0) return {ok: false, issues};
  return {ok: true, value: {definitionId: definitionId as string, instance}};
}

/**
 * 落盘完整对象校验（用于 Q3 旧 schema 检测）。
 *
 * 额外要求：`id` 非空；`status` 合法；`createdAt` / `updatedAt` 可被 `Date.parse`；
 * `agentReply` 为 string|null；`verifiedAt` 当且仅当 status 为 `verified` 时为可解析的
 * ISO 字符串，否则必须为 null。
 */
export function validateNote(v: unknown): ValidationResult<Note> {
  if (!isRecord(v)) return fail('note', '必须是对象');
  const issues: ValidationIssue[] = [];

  const id = v.id;
  if (typeof id !== 'string' || id.length === 0) {
    issues.push({path: 'id', message: '必须是非空字符串'});
  }

  const status = v.status;
  if (!isNoteStatus(status)) {
    issues.push({path: 'status', message: `必须是 ${NOTE_STATUSES.join(' / ')} 之一`});
  }

  for (const key of ['createdAt', 'updatedAt'] as const) {
    const value = v[key];
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
      issues.push({path: key, message: '必须是可解析的 ISO 8601 字符串'});
    }
  }

  const compositionId = v.compositionId;
  if (typeof compositionId !== 'string' || compositionId.length === 0) {
    issues.push({path: 'compositionId', message: '必须是非空字符串'});
  }

  const anchor = validateFrameAnchor(v.frameAnchor);
  if (!anchor.ok) issues.push(...anchor.issues);

  let fingerprint: ElementFingerprint | null = null;
  if (!('fingerprint' in v)) {
    issues.push({path: 'fingerprint', message: '字段缺失（整帧意见请显式传 null）'});
  } else if (v.fingerprint !== null) {
    const fp = validateElementFingerprint(v.fingerprint);
    if (!fp.ok) issues.push(...fp.issues);
    else fingerprint = fp.value;
  }

  if (!isNoteCategory(v.category)) {
    issues.push({path: 'category', message: `必须是 ${NOTE_CATEGORIES.join(' / ')} 之一`});
  }

  if (typeof v.text !== 'string') {
    issues.push({path: 'text', message: '必须是字符串'});
  }

  if (!isNoteSeverity(v.severity)) {
    issues.push({path: 'severity', message: `必须是 ${NOTE_SEVERITIES.join(' / ')} 之一`});
  }

  const agentReply = v.agentReply;
  if (agentReply !== null && typeof agentReply !== 'string') {
    issues.push({path: 'agentReply', message: '必须是字符串或 null'});
  }

  const verifiedAt = v.verifiedAt;
  if (status === 'verified') {
    if (typeof verifiedAt !== 'string' || Number.isNaN(Date.parse(verifiedAt))) {
      issues.push({
        path: 'verifiedAt',
        message: '状态为 verified 时必须是可解析的 ISO 8601 字符串',
      });
    }
  } else if (verifiedAt !== null) {
    issues.push({
      path: 'verifiedAt',
      message: '非 verified 状态时必须为 null',
    });
  }

  if (issues.length > 0) return {ok: false, issues};

  return {
    ok: true,
    value: {
      id: id as string,
      status: status as NoteStatus,
      createdAt: v.createdAt as string,
      updatedAt: v.updatedAt as string,
      compositionId: compositionId as string,
      frameAnchor: (anchor as {ok: true; value: FrameAnchor}).value,
      fingerprint,
      category: v.category as NoteCategory,
      text: v.text as string,
      severity: v.severity as NoteSeverity,
      agentReply: agentReply as string | null,
      verifiedAt: verifiedAt as string | null,
    },
  };
}

/**
 * 单合成时间轴（桶）契约校验。纯校验，不做加载或适配。
 *
 * 不变式（补充 2 §1.1 的 1–4 + 主笔记 §7A.3）：
 * - shots / acts 按 start 升序；shotId 唯一；durationInFrames >= 1；start >= 0；
 * - 相邻镜头不重叠（允许空隙）；actId 非 null 时必须在 acts 中；acts 可为空；
 * - **不变式 7**：shotId 不得等于 `opts.compositionId`（该字符串是合成级锚点哨兵）。
 * `opts.fps` / `opts.durationInFrames` 提供时额外校验帧率一致性与越界（V1 绑定校验）。
 */
export function validateTimeline(
  v: unknown,
  opts: {fps?: number; durationInFrames?: number; compositionId?: string} = {},
): ValidationResult<Timeline> {
  if (!isRecord(v)) return fail('timeline', '必须是对象');
  const issues: ValidationIssue[] = [];

  if (v.version !== undefined && v.version !== 1) {
    issues.push({path: 'version', message: '必须是 1（桶内可省略）'});
  }

  const fps = v.fps;
  if (!isFiniteNumber(fps) || fps <= 0) {
    issues.push({path: 'fps', message: '必须是正数'});
  } else if (typeof opts.fps === 'number' && fps !== opts.fps) {
    issues.push({
      path: 'fps',
      message: `时间轴 fps=${fps} 与合成 fps=${opts.fps} 不一致`,
    });
  }

  const actsResult = parseActs(v.acts, issues);
  const shotsResult = parseShots(v.shots, actsResult, issues, opts);

  if (issues.length > 0) return {ok: false, issues};
  return {
    ok: true,
    value: {
      version: 1,
      fps: fps as number,
      shots: shotsResult,
      acts: actsResult,
    },
  };
}

export type TimelineFileIssue = ValidationIssue & {compositionId: string | null};

export type TimelineFileResult =
  | {ok: true; value: TimelineFile; warnings: TimelineFileWarning[]}
  | {ok: false; issues: TimelineFileIssue[]};

export type TimelineFileWarning = {
  code: 'unknown-composition' | 'no-composition-covered';
  compositionId: string | null;
};

/**
 * 多合成时间轴文件校验（补充 2 §1.1 / §2）。**只做 V0 结构校验**，
 * 不接触项目实际合成列表（那属 V1 绑定校验，需浏览器收割后才有）。
 *
 * - 外层必须 `{version:1, compositions:{...}}`（糖衣归一化由加载层负责，不在此处）。
 * - 每个桶单独校验；任一桶失败 → 整体失败（V0 致命，补充 2 §5.2）。
 * - `opts.compositionIds` 提供时，表里出现项目不存在的合成 → 警告而非失败（§2）。
 */
export function validateTimelineFile(
  v: unknown,
  opts: {compositionIds?: readonly string[]} = {},
): TimelineFileResult {
  if (!isRecord(v)) {
    return {ok: false, issues: [{path: 'timeline', message: '必须是对象', compositionId: null}]};
  }

  const issues: TimelineFileIssue[] = [];
  if (v.version !== 1) {
    issues.push({path: 'version', message: '必须是 1', compositionId: null});
  }

  const rawBuckets = v.compositions;
  if (!isRecord(rawBuckets)) {
    issues.push({
      path: 'compositions',
      message: '必须是按合成 ID 分桶的对象',
      compositionId: null,
    });
    return {ok: false, issues};
  }

  const compositions: Record<string, Timeline> = {};
  for (const compositionId of Object.keys(rawBuckets)) {
    const bucket = validateTimeline(rawBuckets[compositionId], {compositionId});
    if (!bucket.ok) {
      for (const issue of bucket.issues) {
        issues.push({
          path: `compositions["${compositionId}"].${issue.path}`,
          message: issue.message,
          compositionId,
        });
      }
      continue;
    }
    compositions[compositionId] = bucket.value;
  }

  if (issues.length > 0) return {ok: false, issues};

  const warnings: TimelineFileWarning[] = [];
  const known = opts.compositionIds;
  if (known) {
    const knownSet = new Set(known);
    for (const compositionId of Object.keys(compositions)) {
      if (!knownSet.has(compositionId)) {
        warnings.push({code: 'unknown-composition', compositionId});
      }
    }
    if (known.length > 0 && !known.some((id) => id in compositions)) {
      warnings.push({code: 'no-composition-covered', compositionId: null});
    }
  }

  return {ok: true, value: {version: 1, compositions}, warnings};
}

function parseActs(raw: unknown, issues: ValidationIssue[]): Act[] {
  if (!Array.isArray(raw)) {
    issues.push({path: 'acts', message: '必须是数组（可为空）'});
    return [];
  }
  const acts: Act[] = [];
  const seen = new Set<number>();
  let prevEnd = -Infinity;

  raw.forEach((item, index) => {
    const base = `acts[${index}]`;
    if (!isRecord(item)) {
      issues.push({path: base, message: '必须是对象'});
      return;
    }
    const {actId, start, durationInFrames} = item;
    if (!isNonNegativeInt(actId)) {
      issues.push({path: `${base}.actId`, message: '必须是非负整数'});
    } else if (seen.has(actId)) {
      issues.push({path: `${base}.actId`, message: `重复的 actId：${actId}`});
    } else {
      seen.add(actId);
    }
    if (!isNonNegativeInt(start)) {
      issues.push({path: `${base}.start`, message: '必须是非负整数'});
    } else {
      if (start < prevEnd) {
        issues.push({path: `${base}.start`, message: '必须按 start 升序且不重叠'});
      }
      if (isNonNegativeInt(durationInFrames) && durationInFrames >= 1) {
        prevEnd = start + durationInFrames;
      }
    }
    if (!isNonNegativeInt(durationInFrames) || durationInFrames < 1) {
      issues.push({path: `${base}.durationInFrames`, message: '必须是 >= 1 的整数'});
    }
    if (isNonNegativeInt(actId) && isNonNegativeInt(start) && isNonNegativeInt(durationInFrames)) {
      acts.push({actId, start, durationInFrames});
    }
  });

  return acts;
}

function parseShots(
  raw: unknown,
  acts: readonly Act[],
  issues: ValidationIssue[],
  opts: {fps?: number; durationInFrames?: number; compositionId?: string},
): Shot[] {
  if (!Array.isArray(raw)) {
    issues.push({path: 'shots', message: '必须是数组'});
    return [];
  }
  const shots: Shot[] = [];
  const seen = new Set<string>();
  const actIds = new Set(acts.map((act) => act.actId));
  let prevEnd = -Infinity;

  raw.forEach((item, index) => {
    const base = `shots[${index}]`;
    if (!isRecord(item)) {
      issues.push({path: base, message: '必须是对象'});
      return;
    }
    const {shotId, start, durationInFrames, actId} = item;

    if (typeof shotId !== 'string' || shotId.length === 0) {
      issues.push({path: `${base}.shotId`, message: '必须是非空字符串'});
    } else if (seen.has(shotId)) {
      issues.push({path: `${base}.shotId`, message: `重复的 shotId：${shotId}`});
    } else if (opts.compositionId !== undefined && shotId === opts.compositionId) {
      issues.push({
        path: `${base}.shotId`,
        message: `shotId 不得等于 compositionId（${opts.compositionId} 是合成级锚点哨兵）`,
      });
    } else {
      seen.add(shotId);
    }

    if (!isNonNegativeInt(start)) {
      issues.push({path: `${base}.start`, message: '必须是非负整数'});
    } else if (start < prevEnd) {
      issues.push({path: `${base}.start`, message: '必须按 start 升序且不与前一镜头重叠'});
    }

    if (!isNonNegativeInt(durationInFrames) || durationInFrames < 1) {
      issues.push({path: `${base}.durationInFrames`, message: '必须是 >= 1 的整数'});
    }

    if (actId !== null) {
      if (!isNonNegativeInt(actId)) {
        issues.push({path: `${base}.actId`, message: '必须是非负整数或 null'});
      } else if (!actIds.has(actId)) {
        issues.push({path: `${base}.actId`, message: `引用了不存在的 actId：${actId}`});
      }
    }

    if (
      isNonNegativeInt(start) &&
      isNonNegativeInt(durationInFrames) &&
      durationInFrames >= 1
    ) {
      prevEnd = start + durationInFrames;
      if (
        typeof opts.durationInFrames === 'number' &&
        prevEnd > opts.durationInFrames
      ) {
        issues.push({
          path: `${base}`,
          message: `超出合成总帧数（${prevEnd} > ${opts.durationInFrames}）`,
        });
      }
    }

    if (
      typeof shotId === 'string' &&
      shotId.length > 0 &&
      isNonNegativeInt(start) &&
      isNonNegativeInt(durationInFrames) &&
      durationInFrames >= 1 &&
      (actId === null || isNonNegativeInt(actId))
    ) {
      shots.push({shotId, start, durationInFrames, actId: actId as number | null});
    }
  });

  return shots;
}

function fail(path: string, message: string): {ok: false; issues: ValidationIssue[]} {
  return {ok: false, issues: [{path, message}]};
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}
