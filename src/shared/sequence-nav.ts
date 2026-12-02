/** 序列导航：组/段两级跳转（R11-SEQ-02/03，v0.4.0）。
 *
 * 语义与 v0.3.0 的幕/镜两级保持同构（设计 §4.3）：
 * 上一组在组内回本组起点、在起点回上一组、无上一组禁用；
 * 下一组取下一个顶层序列起点，无下一组禁用；段阶梯只含叶序列。
 *
 * 区间全部来自 `sequence-tree.ts` 的绝对窗口（已与父窗口/合成长度取交集），
 * 不再读 `timeline.json`，因此不存在「幕间空隙」以外的第二套判定。
 */

import {
  displayableNodes,
  ladder,
  nextLadderTarget,
  prevLadderTarget,
  type SequenceNode,
} from './sequence-tree.ts';

export type NavTarget = {
  name: string;
  key: string;
  absFrom: number;
  absDuration: number;
  depth: number;
};

function toTarget(node: SequenceNode): NavTarget {
  return {
    name: node.name,
    key: node.key,
    absFrom: node.absFrom,
    absDuration: node.absDuration,
    depth: node.depth,
  };
}

/** 顶层可见序列（depth 0，排除隐藏与媒体），按 absFrom 升序、起点去重。 */
export function groupTargets(nodes: readonly SequenceNode[]): NavTarget[] {
  const list = displayableNodes(nodes)
    .filter((node) => node.depth === 0)
    .sort(
      (a, b) =>
        a.absFrom - b.absFrom || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  const seen = new Set<number>();
  const out: NavTarget[] = [];
  for (const node of list) {
    if (seen.has(node.absFrom)) continue;
    seen.add(node.absFrom);
    out.push(toTarget(node));
  }
  return out;
}

/** 叶序列阶梯（无可见子节点），按 absFrom 升序、起点去重。 */
export function segmentTargets(nodes: readonly SequenceNode[]): NavTarget[] {
  const seen = new Set<number>();
  const out: NavTarget[] = [];
  for (const node of ladder(nodes)) {
    if (seen.has(node.absFrom)) continue;
    seen.add(node.absFrom);
    out.push(toTarget(node));
  }
  return out;
}

export function prevGroupTarget(
  nodes: readonly SequenceNode[],
  frame: number,
): number | null {
  return prevLadderTarget(nodes, frame, 'group');
}

export function nextGroupTarget(
  nodes: readonly SequenceNode[],
  frame: number,
): number | null {
  return nextLadderTarget(nodes, frame, 'group');
}

export function prevSegmentTarget(
  nodes: readonly SequenceNode[],
  frame: number,
): number | null {
  return prevLadderTarget(nodes, frame, 'segment');
}

export function nextSegmentTarget(
  nodes: readonly SequenceNode[],
  frame: number,
): number | null {
  return nextLadderTarget(nodes, frame, 'segment');
}
