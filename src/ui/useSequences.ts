/** 序列目录：扫描 + 实时合并（R11-SEQ-01，v0.4.0）。
 *
 * 两层（设计 §3.4）：
 *  1. **扫描**：切换合成后在同一 `<Player>` 上逐帧走一遍，收集每帧快照；
 *  2. **实时合并**：每次观察者快照到达就并入目录，已消失的节点保留但 `live=false`。
 *
 * 目录只增不删（会话内），因为往回拖动时删节点会让树「缺一块」。
 */

import React from 'react';
import {
  buildNodes,
  displayableNodes,
  hitPath,
  type RawSequence,
  type SequenceNode,
} from '../shared/sequence-tree.ts';

export type ScanState = 'idle' | 'scanning' | 'done' | 'skipped' | 'unavailable';

export type {SequenceCatalog} from '../shared/sequence-anchor.ts';

import type {SequenceCatalog} from '../shared/sequence-anchor.ts';

/** 浏览器侧目录：在共享六态目录之上附加随机 id 索引与扫描计数。 */
export type CatalogState = SequenceCatalog & {
  byKey: Map<string, SequenceNode>;
  scannedFrames: number;
};

export type ScanProgress = {
  scanned: number;
  total: number;
  done: boolean;
  skipped: boolean;
};

export const EMPTY_CATALOG: CatalogState = {
  compositionId: null,
  nodes: [],
  byKey: new Map(),
  scan: 'idle',
  scannedFrames: 0,
};

/**
 * 快照内结构去重：按「父链 + 类型 + 名称 + 时间参数」签名保留一份。
 *
 * 注册表在重新挂载的瞬间可能同时持有旧、新两个随机 id；不去重会让
 * 同级同名序号分裂成 `#0` / `#1`，树里出现重复节点。
 */
function dedupeRawSnapshot(snapshot: readonly RawSequence[]): RawSequence[] {
  const byId = new Map(snapshot.map((sequence) => [sequence.id, sequence]));
  const signature = (sequence: RawSequence, seen: Set<string>): string => {
    if (seen.has(sequence.id)) return '';
    seen.add(sequence.id);
    const parent = sequence.parent ? byId.get(sequence.parent) ?? null : null;
    const parentSig = parent ? signature(parent, seen) : '';
    return [
      parentSig,
      sequence.type,
      sequence.displayName,
      sequence.from,
      sequence.duration,
      sequence.trimBefore ?? 0,
      sequence.sequencePlaybackRate,
      sequence.showInTimeline ? '1' : '0',
    ].join('|');
  };
  const keptBySig = new Map<string, RawSequence>();
  const remap = new Map<string, string>();
  for (const sequence of snapshot) {
    const sig = signature(sequence, new Set());
    const kept = keptBySig.get(sig);
    if (kept) {
      remap.set(sequence.id, kept.id);
      continue;
    }
    keptBySig.set(sig, sequence);
  }
  if (remap.size === 0) return [...snapshot];
  return snapshot
    .filter((sequence) => !remap.has(sequence.id))
    .map((sequence) =>
      sequence.parent && remap.has(sequence.parent)
        ? {...sequence, parent: remap.get(sequence.parent)!}
        : sequence,
    );
}

/** 结构签名（不含结构键）：用于识别「同一序列换了键」的迁移残影。 */
function structureSignature(node: SequenceNode): string {
  return [
    node.name,
    node.kind,
    node.from,
    node.duration,
    node.trim,
    node.rate,
    node.absFrom,
    node.absDuration,
  ].join('|');
}

/** 把一帧快照并入目录：新节点加入，消失的节点保留并置 `live=false`。 */
export function mergeCatalog(
  previous: CatalogState,
  compositionId: string,
  snapshot: readonly RawSequence[],
  compositionDuration: number,
  scan: ScanState,
  scannedFrames: number,
): CatalogState {
  // 合成切换 → 目录整体重建（F18：结构键不变，随机 id 会变）。
  const sameComposition = previous.compositionId === compositionId;

  // 单帧快照在结构上是闭合的（父子同帧出现），逐帧建树再按结构键合并即可。
  // 瞬时双挂载（旧挂载未注销 + 新挂载已注册）先按结构签名去重。
  const unique = dedupeRawSnapshot(snapshot);

  const next = new Map<string, SequenceNode>();
  for (const node of buildNodes(unique, compositionDuration)) {
    next.set(node.key, {...node, live: true});
  }
  if (sameComposition) {
    // 已消失的节点保留但置 `live=false`（往回拖动时树不缺块）。
    // 但同一结构若已在本帧以新键出现（父链后到、结构键随之变化），
    // 旧键只是**迁移前的残影**，保留会让树里出现重复节点。
    const liveSignatures = new Set(
      [...next.values()].map((node) => structureSignature(node)),
    );
    for (const [key, node] of previous.byKey) {
      if (next.has(key)) continue;
      if (liveSignatures.has(structureSignature(node))) continue;
      next.set(key, {...node, live: false});
    }
  }

  const nodes = [...next.values()].sort(
    (a, b) =>
      a.absFrom - b.absFrom ||
      a.absDuration - b.absDuration ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  return {compositionId, nodes, byKey: next, scan, scannedFrames};
}

export type SequenceStore = {
  catalog: CatalogState;
  /** 当前帧的命中路径（根在前、最内层在后）。 */
  hitPath: SequenceNode[];
  /**
   * 当前帧全部可见的展示节点（含兄弟重叠）。
   *
   * 设计 §4.1：实时高亮要把 `hitPath` 每一层都点亮；N-E14 进一步要求
   * **同帧重叠的兄弟段也一起高亮**（Hero/Pic 完全重叠）。因此这里取
   * 「可见 + 展示 + 在命中路径祖先链上或是其兄弟」的集合。
   */
  currentKeys: Set<string>;
  /** 最内层可见序列；无命中为 null。 */
  innermost: SequenceNode | null;
  /** 把观察者快照并入目录（Stage 每次快照到达时调用）。 */
  onSnapshot: (snapshot: RawSequence[]) => void;
  /** 扫描进度（Stage 驱动）。 */
  onScanProgress: (progress: ScanProgress) => void;
  /** 能力探测失败时整体降级。 */
  markUnavailable: () => void;
};

/**
 * 序列目录 hook。
 *
 * `compositionId` 变化时清空并等待新一轮扫描；`duration` 参与窗口计算。
 */
export function useSequences(
  compositionId: string | null,
  compositionDuration: number,
  frame: number,
): SequenceStore {
  const [catalog, setCatalog] = React.useState<CatalogState>(EMPTY_CATALOG);

  // 合成切换：清空目录（扫描由 Stage 在重挂载后触发）。
  React.useEffect(() => {
    setCatalog(
      compositionId
        ? {
          compositionId,
          nodes: [],
          byKey: new Map(),
          scan: 'scanning',
          scannedFrames: 0,
        }
        : EMPTY_CATALOG,
    );
  }, [compositionId]);

  const scanRef = React.useRef<ScanState>('idle');
  const scannedRef = React.useRef(0);

  const onSnapshot = React.useCallback(
    (snapshot: RawSequence[]) => {
      setCatalog((prev) => {
        if (!compositionId) return prev;
        // 实时快照不会把 `scanning` 提前改成 done：扫描结束由 onScanProgress 决定。
        const scan = scanRef.current === 'unavailable' ? 'unavailable' : prev.scan;
        return mergeCatalog(
          prev,
          compositionId,
          snapshot,
          compositionDuration,
          scan,
          scannedRef.current,
        );
      });
    },
    [compositionId, compositionDuration],
  );

  const onScanProgress = React.useCallback(
    (progress: ScanProgress) => {
      scanRef.current = progress.done
        ? progress.skipped
          ? 'skipped'
          : 'done'
        : 'scanning';
      scannedRef.current = progress.scanned;
      setCatalog((prev) =>
        prev.compositionId === null
          ? prev
          : {...prev, scan: scanRef.current, scannedFrames: progress.scanned},
      );
    },
    [],
  );

  const markUnavailable = React.useCallback(() => {
    scanRef.current = 'unavailable';
    setCatalog((prev) => ({...prev, scan: 'unavailable'}));
  }, []);

  const path = React.useMemo(
    () => hitPath(catalog.nodes, frame),
    [catalog.nodes, frame],
  );

  const currentKeys = React.useMemo(() => {
    const keys = new Set(path.map((node) => node.key));
    if (path.length === 0) return keys;
    // 命中链上每一层的兄弟段只要同帧可见就一起高亮（重叠交叉淡化场景）。
    const visible = displayableNodes(catalog.nodes).filter(
      (node) => frame >= node.absFrom && frame < node.absFrom + node.absDuration,
    );
    for (const node of visible) {
      const onChain = path.some((hit) => hit.key === node.key);
      const siblingOfChain = path.some((hit) => hit.parentKey === node.parentKey);
      if (onChain || siblingOfChain) keys.add(node.key);
    }
    return keys;
  }, [path, catalog.nodes, frame]);

  return {
    catalog,
    hitPath: path,
    currentKeys,
    innermost: path.length > 0 ? path[path.length - 1] : null,
    onSnapshot,
    onScanProgress,
    markUnavailable,
  };
}
