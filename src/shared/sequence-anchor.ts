/** 原生序列锚点：写入与读时判定（R11-SEQ-04，v0.4.0）。
 *
 * 零迁移口径（裁决 U3/U4）：`shotId = "seq:" + 结构键`、`shotRelativeFrame = abs - absFrom`、
 * `actId = null`、`actRelativeFrame = null`。`FrameAnchor` 形状不变，`feedback.json`
 * 不新增字段、不改字节。
 *
 * 旧锚点（`shotId` 不以 `seq:` 开头，含 `shotId === compositionId` 的合成级哨兵）
 * **只读展示**：本模块只对原生锚点产出判定，旧锚点不可能被误判成「需复核」。
 */

import type {FrameAnchor} from './types.ts';
import type {SequenceNode} from './sequence-tree.ts';

export const NATIVE_PREFIX = 'seq:';

/** 结构键长度上限（与 `validate.ts` 的 `shotId` 上限一致）。 */
const SHOT_ID_MAX = 200;

/** 原生锚点六态（设计 §5.3）。 */
export type NativeOutcome =
  | 'exact'
  | 'frame-outside-sequence'
  | 'sequence-moved'
  | 'sequence-missing'
  | 'pending'
  | 'catalog-unavailable';

export type OutcomeSeverity = 'none' | 'info' | 'error';

export type SequenceCatalog = {
  compositionId: string | null;
  nodes: SequenceNode[];
  scan: 'idle' | 'scanning' | 'done' | 'skipped' | 'unavailable';
};

export type ResolveNativeInput = {
  stored: FrameAnchor;
  catalog: SequenceCatalog;
};

export type NativeResolution = {
  outcome: NativeOutcome;
  severity: OutcomeSeverity;
  /** error 级为 true；info 级不算「需人工复核」。 */
  needsReview: boolean;
  /** 相对帧按当前窗口实时重算；无窗口时为存储值。 */
  relativeFrame: number;
  /** 原样保留的存储值（读路径绝不回写）。 */
  derived: FrameAnchor;
  /** 命中的节点（exact / frame-outside-sequence / sequence-moved 时非空）。 */
  node: SequenceNode | null;
};

/** 是否原生序列锚点：只看 `seq:` 前缀，大小写敏感、必须在开头。 */
export function isNativeAnchor(anchor: {shotId: string}): boolean {
  return typeof anchor.shotId === 'string' && anchor.shotId.startsWith(NATIVE_PREFIX);
}

/** 结构键 → `shotId`，超长截断（与 `sequence-tree.ts` 的键上限同口径）。 */
export function shotIdFromKey(key: string): string {
  const full = `${NATIVE_PREFIX}${key}`;
  if (full.length <= SHOT_ID_MAX) return full;
  return `${full.slice(0, SHOT_ID_MAX - 1)}…`;
}

export type AnchorFromSequenceResult =
  | {ok: true; anchor: FrameAnchor; kind: 'sequence' | 'composition'}
  | {ok: false; reason: 'frame-out-of-composition'; absoluteFrame: number};

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/**
 * 写入时求五值（设计 §5.1）。
 *
 * - 命中序列 → `seq:` + 结构键、相对帧 = `abs - absFrom`、`actId` 恒 null；
 * - 无命中（序列间隙/无序列）→ 合成级哨兵，绝对帧即相对帧；
 * - 越界（负数 / 非整数 / ≥ duration）→ `ok:false`，由调用方返回 400。
 */
export function anchorFromSequence(
  absoluteFrame: number,
  compositionId: string,
  innermost: SequenceNode | null,
  compositionDuration?: number,
): AnchorFromSequenceResult {
  if (!isNonNegativeInt(absoluteFrame)) {
    return {ok: false, reason: 'frame-out-of-composition', absoluteFrame};
  }
  if (
    typeof compositionDuration === 'number' &&
    absoluteFrame >= compositionDuration
  ) {
    return {ok: false, reason: 'frame-out-of-composition', absoluteFrame};
  }

  if (!innermost) {
    return {
      ok: true,
      kind: 'composition',
      anchor: {
        absoluteFrame,
        shotId: compositionId,
        shotRelativeFrame: absoluteFrame,
        actId: null,
        actRelativeFrame: null,
      },
    };
  }

  return {
    ok: true,
    kind: 'sequence',
    anchor: {
      absoluteFrame,
      shotId: shotIdFromKey(innermost.key),
      shotRelativeFrame: Math.max(0, absoluteFrame - innermost.absFrom),
      actId: null,
      actRelativeFrame: null,
    },
  };
}

function keyOfShotId(shotId: string): string {
  return shotId.startsWith(NATIVE_PREFIX) ? shotId.slice(NATIVE_PREFIX.length) : shotId;
}

function findNode(catalog: SequenceCatalog, key: string): SequenceNode | null {
  const exact = catalog.nodes.find((node) => node.key === key);
  if (exact) return exact;
  // 键被截断时按前缀匹配（设计 §3.6：读时仍按前缀匹配）。
  const prefix = key.replace(/…$/, '');
  if (prefix === key) return null;
  const matches = catalog.nodes.filter((node) => node.key.startsWith(prefix));
  return matches.length === 1 ? matches[0] : null;
}

/**
 * 读时判定（设计 §5.3 六态）。
 *
 * 判定顺序：能力不可用 → 扫描未完成 → 键不存在 → 帧越出窗口 → 起点移动 → 精确。
 * `pending` / `catalog-unavailable` 期间**绝不**判 error，避免扫描途中满屏「需复核」。
 */
export function resolveNativeAnchor(input: ResolveNativeInput): NativeResolution {
  const {stored, catalog} = input;
  const base = {derived: stored, node: null, relativeFrame: stored.shotRelativeFrame};

  if (catalog.scan === 'unavailable') {
    return {...base, outcome: 'catalog-unavailable', severity: 'info', needsReview: false};
  }
  if (catalog.scan !== 'done' && catalog.scan !== 'skipped') {
    return {...base, outcome: 'pending', severity: 'info', needsReview: false};
  }

  const key = keyOfShotId(stored.shotId);
  const node = findNode(catalog, key);
  if (!node) {
    return {...base, outcome: 'sequence-missing', severity: 'error', needsReview: true};
  }

  const abs = stored.absoluteFrame;
  const inWindow = abs >= node.absFrom && abs < node.absFrom + node.absDuration;
  const relativeFrame = Math.max(0, abs - node.absFrom);
  if (!inWindow) {
    return {
      derived: stored,
      node,
      relativeFrame,
      outcome: 'frame-outside-sequence',
      severity: 'error',
      needsReview: true,
    };
  }

  // 起点移动：落盘相对帧与新起点推出的原起点不一致。
  const storedStart = abs - stored.shotRelativeFrame;
  if (storedStart !== node.absFrom) {
    return {
      derived: stored,
      node,
      relativeFrame,
      outcome: 'sequence-moved',
      severity: 'info',
      needsReview: false,
    };
  }

  return {
    derived: stored,
    node,
    relativeFrame,
    outcome: 'exact',
    severity: 'none',
    needsReview: false,
  };
}
