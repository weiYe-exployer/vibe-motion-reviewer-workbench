/** 时间轴摄入与绑定校验（主笔记 §7A、补充 2 §1–§5）。
 *
 * 输入唯一形状：按合成 ID 分桶的 JSON `{version:1, compositions:{...}}`。
 * 分两段校验：
 *  - V0 结构校验：CLI 启动时立刻做，失败即致命（调用方退出码 1）。
 *  - V1 绑定校验：必须等浏览器回传合成元数据（`PUT /api/compositions`）后才可做，
 *    在此之前状态为 `pending`（显式降级，不静默放行）。
 */

import fs from 'node:fs';
import type {Timeline, TimelineFile} from '../shared/frame-anchor.ts';
import {validateTimeline, validateTimelineFile} from '../shared/validate.ts';
import type {CompositionInfo} from '../shared/types.ts';

export type TimelineSource = 'file' | 'none' | 'invalid';

export type BindingState = 'pending' | 'ok' | 'partial' | 'error';

export type TimelineWarning = {
  code: 'unknown-composition' | 'no-composition-covered' | 'md-heal-failed';
  compositionId: string | null;
  message?: string;
};

export type TimelineState = {
  /** 结构校验是否通过。 */
  structural: 'ok' | 'error';
  /** 逐合成桶（结构通过时才有内容）。 */
  buckets: Record<string, Timeline>;
  source: Record<string, TimelineSource>;
  errors: Record<string, string[]>;
  warnings: TimelineWarning[];
  binding: BindingState;
  /** 是否提供了时间轴文件。 */
  provided: boolean;
};

export type TimelineLoadResult =
  | {ok: true; state: TimelineState}
  | {ok: false; message: string; issues: Array<{path: string; message: string}>};

/** 读取并做 V0 结构校验。文件不存在 → 未提供的空状态。 */
export function loadTimelineFile(filePath: string): TimelineLoadResult {
  if (!fs.existsSync(filePath)) {
    return {
      ok: true,
      state: {
        structural: 'ok',
        buckets: {},
        source: {},
        errors: {},
        warnings: [],
        binding: 'ok',
        provided: false,
      },
    };
  }

  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return {
      ok: false,
      message: `无法读取时间轴文件：${filePath}（${(err as Error).message}）`,
      issues: [],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      message: `时间轴不是合法 JSON：${filePath}（${(err as Error).message}）`,
      issues: [],
    };
  }

  const result = validateTimelineFile(parsed);
  if (!result.ok) {
    return {
      ok: false,
      message: `时间轴结构校验失败：${filePath}`,
      issues: result.issues.map((i) => ({path: i.path, message: i.message})),
    };
  }

  const buckets = (result.value as TimelineFile).compositions;
  const source: Record<string, TimelineSource> = {};
  for (const id of Object.keys(buckets)) source[id] = 'file';

  return {
    ok: true,
    state: {
      structural: 'ok',
      buckets,
      source,
      errors: {},
      warnings: result.warnings,
      binding: 'pending',
      provided: true,
    },
  };
}

/**
 * V1 绑定校验：需要真实合成元数据。
 *
 * - 表里出现项目不存在的合成 → 该桶标记 `invalid` + warning。
 * - fps 不一致 / 镜头越出 durationInFrames → 该桶 `invalid` + errors。
 * - 项目合成没有桶 → `none`（合法，退化为合成级锚定）。
 */
export function bindTimeline(
  state: TimelineState,
  compositions: readonly CompositionInfo[],
): TimelineState {
  if (!state.provided) {
    return {...state, binding: 'ok'};
  }

  const byId = new Map(compositions.map((c) => [c.id, c]));
  const source: Record<string, TimelineSource> = {};
  const errors: Record<string, string[]> = {};
  const warnings: TimelineWarning[] = state.warnings.filter(
    (w) => w.code !== 'unknown-composition',
  );

  for (const [compositionId, timeline] of Object.entries(state.buckets)) {
    const composition = byId.get(compositionId);
    if (!composition) {
      source[compositionId] = 'invalid';
      errors[compositionId] = ['项目中不存在该合成'];
      warnings.push({code: 'unknown-composition', compositionId});
      continue;
    }
    const checked = validateTimeline(timeline, {
      fps: composition.fps,
      durationInFrames: composition.durationInFrames,
      compositionId,
    });
    if (checked.ok) {
      source[compositionId] = 'file';
    } else {
      source[compositionId] = 'invalid';
      errors[compositionId] = checked.issues.map((i) => `${i.path}：${i.message}`);
    }
  }

  for (const composition of compositions) {
    if (!(composition.id in source)) source[composition.id] = 'none';
  }

  const values = Object.values(source);
  const invalidCount = values.filter((v) => v === 'invalid').length;
  const coveredCount = values.filter((v) => v === 'file').length;
  const binding: BindingState =
    invalidCount === 0 ? 'ok' : coveredCount === 0 ? 'error' : 'partial';

  if (compositions.length > 0 && coveredCount === 0 && invalidCount === 0) {
    warnings.push({code: 'no-composition-covered', compositionId: null});
  }

  return {...state, source, errors, warnings, binding};
}

/** 取某合成的时间轴；`invalid` 或缺失返回 null。 */
export function timelineFor(state: TimelineState, compositionId: string): Timeline | null {
  if (state.source[compositionId] !== 'file') return null;
  return state.buckets[compositionId] ?? null;
}
