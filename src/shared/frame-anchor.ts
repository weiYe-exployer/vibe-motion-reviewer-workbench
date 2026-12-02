/** 帧锚定：形状、帧范围工具与读时判定入口（R5 / Q12 / v0.4.0 演进）。
 *
 * v0.4.0（R11-SEQ-05）：时间轴（`Timeline` / `Shot` / `Act`）退役。`deriveAnchor`
 * 这个**读时判定入口**保留，但内部改由原生序列目录（`sequence-anchor.ts`）驱动，
 * 不再接受时间轴表。旧锚点（非 `seq:`）原样返回、不标需复核。
 *
 * 关键约束（沿用 v0.1.0 的裁决，仍然有效）：
 * - 重算以**绝对帧**为基准（Q12）。
 * - 无法核实或越界时保留**原值**，绝不静默重定位（R5.2）。
 * - 本模块不写任何文件。
 */

import type {FrameAnchor} from './types.ts';
import {
  isNativeAnchor,
  resolveNativeAnchor,
  type NativeOutcome,
  type SequenceCatalog,
} from './sequence-anchor.ts';

/** 合成级锚点哨兵：`shotId === compositionId`，真实序列键永不含该形态（带 `#`）。 */
export function isCompositionSentinel(anchor: FrameAnchor, compositionId: string): boolean {
  return anchor.shotId === compositionId;
}

/** 帧号是否为合法的绝对帧（非负整数）。 */
export function isAbsoluteFrame(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 帧是否在合成范围内（`[0, durationInFrames)`）。
 *
 * 未给 `durationInFrames` 时只校验非负整数；历史意见的更新路径不调用本函数，
 * 因此时长缩短导致的越界仍可编辑与关闭。
 */
export function isFrameInComposition(
  frame: unknown,
  durationInFrames?: number,
): boolean {
  if (!isAbsoluteFrame(frame)) return false;
  if (typeof durationInFrames !== 'number') return true;
  return frame < durationInFrames;
}


export type DeriveAnchorOutcome = NativeOutcome | 'legacy';

export type AnchorDerivation = {
  /** 可重算时为按当前目录求出的值；无法核实时为**原值**。 */
  derived: FrameAnchor;
  outcome: DeriveAnchorOutcome;
  severity: 'none' | 'info' | 'error';
  /** error 级为 true；info 级不算「需人工复核」。 */
  needsReview: boolean;
};

export type DeriveAnchorInput = {
  stored: FrameAnchor;
  compositionId: string;
  /** 该合成当前的序列目录。 */
  catalog: SequenceCatalog;
};

/**
 * 读取时判定（v0.4.0 口径）。
 *
 * - 原生锚点（`seq:` 前缀）按目录判定六态（见 `resolveNativeAnchor`）；
 * - 旧锚点（含合成级哨兵）**只读**：不校验、不标需复核、不改字节。
 */
export function deriveAnchor(input: DeriveAnchorInput): AnchorDerivation {
  const {stored, compositionId, catalog} = input;
  if (!isNativeAnchor(stored)) {
    return {
      derived: stored,
      outcome: 'legacy',
      severity: 'none',
      needsReview: false,
    };
  }
  const resolved = resolveNativeAnchor({
    stored,
    catalog:
      catalog.compositionId === compositionId
        ? catalog
        : {compositionId, nodes: [], scan: 'scanning'},
  });
  return {
    derived: resolved.derived,
    outcome: resolved.outcome,
    severity: resolved.severity,
    needsReview: resolved.needsReview,
  };
}
