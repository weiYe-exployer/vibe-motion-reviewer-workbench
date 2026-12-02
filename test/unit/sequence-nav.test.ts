/** R11-SEQ-02/03 序列导航纯函数单测（S-U35…S-U44）。
 *
 * 目标模块 `src/shared/sequence-nav.ts` 在 v0.4.0 步骤 2 基线尚不存在，
 * 本文件在未预期红（`Cannot find module`）。
 *
 * 契约来源：[系统设计 §4.3–§4.4](../../doc/remotion-native-timeline-design.md)。
 * 导航语义与 v0.3.0 的幕/镜两级保持同构：上一组在组内回本组起点、在起点回上一组、
 * 无上一组禁用；下一组取下一个顶层序列起点，无下一组禁用；段阶梯只含叶序列。
 *
 * 与 v0.3.0 的差别：区间由序列树的绝对窗口给出（已与父窗口/合成长度取交集），
 * 不再读 `timeline.json`，因此不存在「幕间空隙」以外的第二套判定。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prevGroupTarget,
  nextGroupTarget,
  prevSegmentTarget,
  nextSegmentTarget,
  groupTargets,
  segmentTargets,
} from '../../src/shared/sequence-nav.ts';
import {buildNodes, type RawSequence} from '../../src/shared/sequence-tree.ts';

let seq = 0;
/** `parent` 在注册表里是父节点的随机 id；这里用 `parentName` 声明意图，由 `tree()` 解析。 */
type RawSpec = Omit<Partial<RawSequence>, 'parent'> & {
  displayName: string;
  parentName?: string;
};

function raw(overrides: RawSpec): RawSequence {
  seq += 1;
  const {parentName, ...rest} = overrides;
  const node: RawSequence & {parentName?: string} = {
    id: `id-${seq}`,
    type: 'sequence',
    from: 0,
    duration: 30,
    trimBefore: null,
    sequencePlaybackRate: 1,
    parent: null,
    showInTimeline: true,
    isInsideSeries: false,
    ...rest,
  };
  if (parentName !== undefined) node.parentName = parentName;
  return node;
}

/** 把 `parentName` 解析成父节点真实 id；名字必须唯一。 */
function tree(list: RawSequence[]): RawSequence[] {
  const byName = new Map<string, RawSequence>();
  for (const node of list) {
    if (byName.has(node.displayName)) throw new Error(`测试树里重名节点：${node.displayName}`);
    byName.set(node.displayName, node);
  }
  return list.map((node) => {
    const withName = node as RawSequence & {parentName?: string};
    if (withName.parentName === undefined) return node;
    const parent = byName.get(withName.parentName);
    if (!parent) throw new Error(`测试树里找不到父节点：${withName.parentName}`);
    const {parentName: _drop, ...rest} = withName;
    return {...rest, parent: parent.id};
  });
}

/**
 * 夹具树（绝对窗口）：
 *   Act1 [0,120)
 *     Scene [20,80)
 *       Beat [30,31)
 *   Fast [130,180)
 *   Trimmed [190,250)
 *   Hidden [260,300)  ← showInTimeline=false，不上阶梯
 *     HiddenChild [265,285) ← 压平到顶层，是叶序列
 *   Acts [300,400)（`<Series>`）
 *     ShotA [300,340)
 *     ShotB [340,400)
 */
const NODES = buildNodes(
  tree([
    raw({displayName: 'Act1', from: 0, duration: 120}),
    raw({displayName: 'Scene', from: 20, duration: 60, parentName: 'Act1'}),
    raw({displayName: 'Beat', from: 10, duration: 1, parentName: 'Scene'}),
    raw({displayName: 'Fast', from: 130, duration: 50, sequencePlaybackRate: 2}),
    raw({displayName: 'Trimmed', from: 190, duration: 60, trimBefore: 20}),
    raw({displayName: 'Hidden', from: 260, duration: 40, showInTimeline: false}),
    raw({displayName: 'HiddenChild', from: 5, duration: 20, parentName: 'Hidden'}),
    raw({displayName: 'Acts', from: 300, duration: 100, isInsideSeries: true}),
    raw({displayName: 'ShotA', from: 0, duration: 40, parentName: 'Acts', isInsideSeries: true}),
    raw({displayName: 'ShotB', from: 40, duration: 60, parentName: 'Acts', isInsideSeries: true}),
  ]),
  480,
);

// ---------------------------------------------------------------- S-U35 组目标

test('S-U35 groupTargets：顶层序列按 absFrom 升序；隐藏节点自身排除、压平后的子节点算顶层', () => {
  const targets = groupTargets(NODES);
  // R3：Hidden 自身不进入阶梯，但其子 HiddenChild 上移到顶层（depth=0），因此是组目标。
  assert.deepEqual(
    targets.map((t) => t.absFrom),
    [0, 130, 190, 265, 300],
    `顶层组起点不符：${JSON.stringify(targets.map((t) => t.absFrom))}`,
  );
  assert.ok(
    !targets.some((t) => t.name === 'Hidden'),
    'showInTimeline=false 的节点自身不得进入组阶梯',
  );
  assert.ok(
    targets.some((t) => t.name === 'HiddenChild'),
    '压平后的子节点必须成为组目标',
  );
});

test('S-U35b 组跳转：组内回本组起点、组起点回上一组、首末禁用、组外回上一组', () => {
  // 首组起点
  assert.equal(prevGroupTarget(NODES, 0), null);
  assert.equal(nextGroupTarget(NODES, 0), 130);

  // Act1 组内（帧 50）→ 回本组起点 0
  assert.equal(prevGroupTarget(NODES, 50), 0);
  // Act1 组内（帧 50）→ 下一组 130
  assert.equal(nextGroupTarget(NODES, 50), 130);

  // 第二组起点 130 → 上一组 0
  assert.equal(prevGroupTarget(NODES, 130), 0);
  assert.equal(nextGroupTarget(NODES, 130), 190);

  // 末组起点 300 → 上一组是 265（HiddenChild，压平后为顶层）；末组下一组禁用
  assert.equal(prevGroupTarget(NODES, 300), 265);
  assert.equal(nextGroupTarget(NODES, 300), null);

  // 末组内（帧 380）→ 回本组起点 300
  assert.equal(prevGroupTarget(NODES, 380), 300);

  // 组外（帧 120–129 之间无组）→ 上一组是 Act1 起点 0，下一组是 130
  assert.equal(prevGroupTarget(NODES, 125), 0);
  assert.equal(nextGroupTarget(NODES, 125), 130);

  // 合成末尾之外（帧 470）→ 上一组是 300，下一组禁用
  assert.equal(prevGroupTarget(NODES, 470), 300);
  assert.equal(nextGroupTarget(NODES, 470), null);
});

// ---------------------------------------------------------------- S-U36 段目标

test('S-U36 segmentTargets：只含叶序列（无可见子节点；隐藏父压平后的子节点算叶）', () => {
  const names = segmentTargets(NODES).map((t) => t.name);
  // 叶：Beat[30,31)、Fast[130,180)、Trimmed[190,250)、
  //     HiddenChild[265,285)（隐藏父压平）、ShotA[300,340)、ShotB[340,400)
  assert.deepEqual(names, ['Beat', 'Fast', 'Trimmed', 'HiddenChild', 'ShotA', 'ShotB']);
  assert.ok(!names.includes('Act1'), '有可见子节点的节点不是叶');
  assert.ok(!names.includes('Scene'), '有可见子节点的节点不是叶');
  assert.ok(!names.includes('Acts'), '有可见子节点的节点不是叶');
  assert.ok(!names.includes('Hidden'), '隐藏节点自身不进入阶梯');
});

test('S-U36b 段跳转：1 帧段是独立一段；段内回本段起点；末段禁用', () => {
  // 叶阶梯起点：Beat 30、Fast 130、Trimmed 190、HiddenChild 265、ShotA 300、ShotB 340
  assert.equal(prevSegmentTarget(NODES, 30), null);
  assert.equal(nextSegmentTarget(NODES, 30), 130);

  // 1 帧段之后紧接着下一段
  assert.equal(prevSegmentTarget(NODES, 130), 30);
  assert.equal(nextSegmentTarget(NODES, 130), 190);

  // ShotB 内（帧 380）→ 回本段起点 340
  assert.equal(prevSegmentTarget(NODES, 380), 340);
  assert.equal(nextSegmentTarget(NODES, 380), null);

  // 段外（帧 100，Act1 内但没有叶序列覆盖）→ 上一段 Beat 起点 30
  assert.equal(prevSegmentTarget(NODES, 100), 30);
  assert.equal(nextSegmentTarget(NODES, 100), 130);

  // 末段之后（帧 450）→ 上一段 ShotB 起点 340
  assert.equal(prevSegmentTarget(NODES, 450), 340);
  assert.equal(nextSegmentTarget(NODES, 450), null);
});

// ---------------------------------------------------------------- S-U37 空目录

test('S-U37 零序列：四个跳转全部返回 null，不抛错', () => {
  const empty = buildNodes([], 90);
  for (const frame of [0, 45, 89]) {
    assert.equal(prevGroupTarget(empty, frame), null);
    assert.equal(nextGroupTarget(empty, frame), null);
    assert.equal(prevSegmentTarget(empty, frame), null);
    assert.equal(nextSegmentTarget(empty, frame), null);
  }
  assert.deepEqual(groupTargets(empty), []);
  assert.deepEqual(segmentTargets(empty), []);
});

// ---------------------------------------------------------------- S-U38 起点相同

test('S-U38 同一 absFrom 的多段：组跳转按去重后的起点序列走，不重复停在同帧', () => {
  // 两个顶层序列都从 0 开始（例如两个并列的 <Sequence from={0}>）。
  const same = buildNodes(
    tree([
      raw({displayName: 'Left', from: 0, duration: 100}),
      raw({displayName: 'Right', from: 0, duration: 100}),
      raw({displayName: 'Third', from: 100, duration: 50}),
    ]),
    200,
  );
  // 起点去重后是 [0, 100]
  assert.deepEqual(groupTargets(same).map((t) => t.absFrom), [0, 100]);
  assert.equal(nextGroupTarget(same, 0), 100, '同起点的第二段不应产生第二个 0 目标');
  assert.equal(prevGroupTarget(same, 100), 0);
});

test('S-U38b 段阶梯同样按起点去重（重叠段的起点只出现一次）', () => {
  const overlap = buildNodes(
    tree([
      raw({displayName: 'A', from: 0, duration: 100}),
      raw({displayName: 'B', from: 50, duration: 100}),
      raw({displayName: 'C', from: 100, duration: 50}),
    ]),
    200,
  );
  assert.deepEqual(segmentTargets(overlap).map((t) => t.absFrom), [0, 50, 100]);
});
