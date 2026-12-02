/** 帧锚定：五值求值 + 读取时判定。纯函数（R5 / Q12 / 主笔记 §7、补充 2 §1–§4）。
 *
 * 关键约束：
 * - 重算以**绝对帧**为基准（Q12 裁决）。
 * - 无法核实或越界时返回**原值**并给出 error 级 outcome，绝不静默重定位（R5.2）。
 * - `outcome` / `needsReview` 是计算值，不是落盘字段；本模块不写任何文件。
 * - **合成级锚点哨兵**：`shotId === compositionId`。时间轴不变式保证真实 shotId 永不等于
 *   其 compositionId，因此哨兵无歧义（补充 2 §1.1 不变式 7）。
 */

import type {FrameAnchor} from './types.ts';

export type Shot = {
  shotId: string;
  start: number;
  durationInFrames: number;
  actId: number | null;
  /** 可选显示名（纯展示字段，不进入意见落盘）。 */
  label?: string;
};

export type Act = {
  actId: number;
  start: number;
  durationInFrames: number;
  /** 可选显示名（纯展示字段，不进入意见落盘）。 */
  label?: string;
};

/** 单个合成的时间轴（桶）。 */
export type Timeline = {
  version: 1;
  fps: number;
  shots: Shot[];
  acts: Act[];
};

/** 按合成 ID 分桶的时间轴文件（补充 2 §1.1，v1 冻结形状）。 */
export type TimelineFile = {
  version: 1;
  compositions: Record<string, Timeline>;
};

/** 半开区间 `[start, start + durationInFrames)` 查找；找不到返回 null。 */
export function findShotAtFrame(
  shots: readonly Shot[],
  absoluteFrame: number,
): Shot | null {
  for (const shot of shots) {
    if (
      absoluteFrame >= shot.start &&
      absoluteFrame < shot.start + shot.durationInFrames
    ) {
      return shot;
    }
  }
  return null;
}

export function findShotById(
  shots: readonly Shot[],
  shotId: string,
): Shot | null {
  for (const shot of shots) {
    if (shot.shotId === shotId) return shot;
  }
  return null;
}

export function findAct(acts: readonly Act[], actId: number | null): Act | null {
  if (actId === null) return null;
  for (const act of acts) {
    if (act.actId === actId) return act;
  }
  return null;
}

/** 该帧是否落在任何镜头之外（时间轴空隙）。 */
export function isFrameInGap(
  shots: readonly Shot[],
  absoluteFrame: number,
): boolean {
  return findShotAtFrame(shots, absoluteFrame) === null;
}

export type AnchorKind = 'shot' | 'composition';

export type AnchorFromFrameResult =
  | {ok: true; anchor: FrameAnchor; kind: AnchorKind}
  | {ok: false; reason: 'frame-out-of-composition'; absoluteFrame: number};

/**
 * 写入时求五值（补充 2 §3.2）。
 *
 * - 落在某镜头内 → 正常五值，`kind='shot'`。
 * - 无表 / 表里没该合成 / 落在镜头间隙 → 合成级锚点（`shotId = compositionId`），`kind='composition'`。
 * - 给定 `compositionDurationInFrames` 且绝对帧越界 → `ok:false`，由调用方返回 400。
 */
export function anchorFromFrame(
  absoluteFrame: number,
  compositionId: string,
  timeline: Timeline | null,
  compositionDurationInFrames?: number,
): AnchorFromFrameResult {
  if (!isNonNegativeInt(absoluteFrame)) {
    return {ok: false, reason: 'frame-out-of-composition', absoluteFrame};
  }
  if (
    typeof compositionDurationInFrames === 'number' &&
    absoluteFrame >= compositionDurationInFrames
  ) {
    return {ok: false, reason: 'frame-out-of-composition', absoluteFrame};
  }

  const shot = timeline ? findShotAtFrame(timeline.shots, absoluteFrame) : null;
  if (!shot) {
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

  const act = findAct(timeline ? timeline.acts : [], shot.actId);
  return {
    ok: true,
    kind: 'shot',
    anchor: {
      absoluteFrame,
      shotId: shot.shotId,
      shotRelativeFrame: absoluteFrame - shot.start,
      actId: shot.actId,
      actRelativeFrame: act ? absoluteFrame - act.start : null,
    },
  };
}

export type AnchorOutcome =
  | 'exact'
  | 'composition-level'
  | 'frame-in-gap'
  | 'adoptable'
  | 'shot-missing'
  | 'frame-outside-shot'
  | 'table-absent-for-real-anchor'
  | 'table-invalid';

export type OutcomeSeverity = 'none' | 'info' | 'error';

export type AnchorDerivation = {
  /** 可重算时为按当前表求出的五值；无法核实时为**原值**。 */
  derived: FrameAnchor;
  outcome: AnchorOutcome;
  severity: OutcomeSeverity;
  /** error 级为 true；info 级不算「需人工复核」。 */
  needsReview: boolean;
};

export type DeriveAnchorInput = {
  stored: FrameAnchor;
  compositionId: string;
  /** 该合成当前的时间轴；null = 无条目。 */
  table: Timeline | null;
  /** 该合成的时间轴绑定校验是否失败（补充 2 §5.2 V1）。 */
  tableInvalid?: boolean;
};

/**
 * 读取时判定（补充 2 §4.2）。纯计算、绝不回写。
 *
 * 判定顺序：
 *   tableInvalid → 'table-invalid'
 *   哨兵锚（shotId === compositionId）：
 *     无表 → 'composition-level'；帧在空隙 → 'frame-in-gap'；否则 → 'adoptable'
 *   真实镜头锚：
 *     无表 → 'table-absent-for-real-anchor'
 *     无此镜头 → 'shot-missing'
 *     帧越出镜头 → 'frame-outside-shot'
 *     否则 → 'exact'
 */
export function deriveAnchor(input: DeriveAnchorInput): AnchorDerivation {
  const {stored, compositionId, table} = input;

  if (input.tableInvalid) {
    return {derived: stored, outcome: 'table-invalid', severity: 'error', needsReview: true};
  }

  if (stored.shotId === compositionId) {
    if (!table) {
      return {
        derived: stored,
        outcome: 'composition-level',
        severity: 'info',
        needsReview: false,
      };
    }
    if (isFrameInGap(table.shots, stored.absoluteFrame)) {
      return {
        derived: stored,
        outcome: 'frame-in-gap',
        severity: 'info',
        needsReview: false,
      };
    }
    return {derived: stored, outcome: 'adoptable', severity: 'info', needsReview: false};
  }

  if (!table) {
    return {
      derived: stored,
      outcome: 'table-absent-for-real-anchor',
      severity: 'error',
      needsReview: true,
    };
  }

  const shot = findShotById(table.shots, stored.shotId);
  if (!shot) {
    return {derived: stored, outcome: 'shot-missing', severity: 'error', needsReview: true};
  }

  const relative = stored.absoluteFrame - shot.start;
  if (relative < 0 || relative >= shot.durationInFrames) {
    return {
      derived: stored,
      outcome: 'frame-outside-shot',
      severity: 'error',
      needsReview: true,
    };
  }

  const act = findAct(table.acts, shot.actId);
  return {
    derived: {
      absoluteFrame: stored.absoluteFrame,
      shotId: shot.shotId,
      shotRelativeFrame: relative,
      actId: shot.actId,
      actRelativeFrame: act ? stored.absoluteFrame - act.start : null,
    },
    outcome: 'exact',
    severity: 'none',
    needsReview: false,
  };
}

/**
 * `adoptable` 的用户显式采纳：把哨兵锚改写为真实镜头锚。
 * 只有 `outcome === 'adoptable'` 时返回新锚点，其余返回 null（调用方不得自行改写）。
 */
export function adoptAnchor(
  derivation: AnchorDerivation,
  compositionId: string,
  table: Timeline,
): FrameAnchor | null {
  if (derivation.outcome !== 'adoptable') return null;
  const {absoluteFrame} = derivation.derived;
  const shot = findShotAtFrame(table.shots, absoluteFrame);
  if (!shot) return null;
  const act = findAct(table.acts, shot.actId);
  return {
    absoluteFrame,
    shotId: shot.shotId,
    shotRelativeFrame: absoluteFrame - shot.start,
    actId: shot.actId,
    actRelativeFrame: act ? absoluteFrame - act.start : null,
  };
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}
