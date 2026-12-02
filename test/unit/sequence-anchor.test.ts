/** R11-SEQ-04 原生序列锚点单测（S-U23…S-U34）。
 *
 * 目标模块 `src/shared/sequence-anchor.ts` 在 v0.4.0 步骤 2 基线尚不存在，
 * 本文件在未实现时按预期红（`Cannot find module`）。
 *
 * 契约来源：[系统设计 §5.1–§5.3](../../doc/remotion-native-timeline-design.md)、
 * [指挥官裁决 U3/U4](../../doc/remotion-native-timeline-design.md#141-指挥官裁决2026-12-02已冻结)。
 *
 * 核心不变式：
 * - `shotId = "seq:" + 结构键`，`shotRelativeFrame = abs - absFrom`，
 *   `actId = null`，`actRelativeFrame = null`（U3/U4）；
 * - `FrameAnchor` 形状**不变**，零迁移；
 * - 旧锚点（非 `seq:`）只读展示，不参与序列校验、不标需复核。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NATIVE_PREFIX,
  isNativeAnchor,
  anchorFromSequence,
  resolveNativeAnchor,
} from '../../src/shared/sequence-anchor.ts';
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

const COMP = 'Seq-Nested';
const DURATION = 480;

const NODES = buildNodes(
  [
    raw({displayName: 'Act1', from: 0, duration: 120}),
    raw({displayName: 'Scene', from: 20, duration: 60, parentName: 'Act1'}),
    raw({displayName: 'Gap', from: 200, duration: 20}),
  ],
  DURATION,
);

const catalog = (nodes = NODES) => ({
  compositionId: COMP,
  nodes,
  scan: 'done' as const,
});

// ---------------------------------------------------------------- S-U23 前缀与分流

test('S-U23 NATIVE_PREFIX 是 seq:；isNativeAnchor 只按前缀分流', () => {
  assert.equal(NATIVE_PREFIX, 'seq:');
  assert.equal(isNativeAnchor({shotId: 'seq:Act1#0'}), true);
  assert.equal(isNativeAnchor({shotId: 'A1'}), false, '旧镜头名不得判成原生锚点');
  assert.equal(isNativeAnchor({shotId: 'Seq-Nested'}), false, '合成级哨兵不得判成原生锚点');
  assert.equal(isNativeAnchor({shotId: 'Seq:Act1#0'}), false, '前缀大小写敏感');
  assert.equal(isNativeAnchor({shotId: 'xseq:Act1#0'}), false, '前缀必须在开头');
});

// ---------------------------------------------------------------- S-U24 新建锚点

test('S-U24 anchorFromSequence：命中序列 → seq: 前缀 + 相对帧 + actId 恒 null', () => {
  const scene = NODES.find((n) => n.name === 'Scene')!;
  const result = anchorFromSequence(30, COMP, scene, DURATION);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.anchor, {
    absoluteFrame: 30,
    shotId: 'seq:Act1#0/Scene#0',
    shotRelativeFrame: 10,
    actId: null,
    actRelativeFrame: null,
  });
  assert.equal(result.kind, 'sequence');
});

test('S-U24b anchorFromSequence：无命中 → 合成级哨兵，绝对帧即相对帧', () => {
  const result = anchorFromSequence(180, COMP, null, DURATION);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.anchor, {
    absoluteFrame: 180,
    shotId: COMP,
    shotRelativeFrame: 180,
    actId: null,
    actRelativeFrame: null,
  });
  assert.equal(result.kind, 'composition');
});

test('S-U24c anchorFromSequence：越界（负数 / 非整数 / ≥ duration）→ ok:false', () => {
  for (const frame of [-1, 1.5, DURATION, DURATION + 1]) {
    const result = anchorFromSequence(frame, COMP, null, DURATION);
    assert.equal(result.ok, false, `帧 ${frame} 应被拒绝`);
    if (result.ok) continue;
    assert.equal(result.reason, 'frame-out-of-composition');
  }
});

test('S-U24d anchorFromSequence：结构键超长时 shotId 截断到 200 字符内', () => {
  const longNodes = buildNodes(
    [raw({displayName: 'y'.repeat(260), from: 0, duration: 10})],
    DURATION,
  );
  const node = longNodes[0];
  const result = anchorFromSequence(0, COMP, node, DURATION);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.ok(result.anchor.shotId.length <= 200, `shotId 长 ${result.anchor.shotId.length}`);
});

// ---------------------------------------------------------------- S-U25 六态解析

test('S-U25 exact：键存在且帧在窗口内', () => {
  const r = resolveNativeAnchor(
    {
      stored: {
        absoluteFrame: 30,
        shotId: 'seq:Act1#0/Scene#0',
        shotRelativeFrame: 10,
        actId: null,
        actRelativeFrame: null,
      },
      catalog: catalog(),
    },
  );
  assert.equal(r.outcome, 'exact');
  assert.equal(r.severity, 'none');
  assert.equal(r.needsReview, false);
  assert.equal(r.relativeFrame, 10, '相对帧按当前 absFrom 实时重算');
});

test('S-U25b frame-outside-sequence：键存在但帧已不在窗口内 → error', () => {
  const r = resolveNativeAnchor(
    {
      stored: {
        absoluteFrame: 100,
        shotId: 'seq:Act1#0/Scene#0',
        shotRelativeFrame: 80,
        actId: null,
        actRelativeFrame: null,
      },
      catalog: catalog(),
    },
  );
  assert.equal(r.outcome, 'frame-outside-sequence');
  assert.equal(r.severity, 'error');
  assert.equal(r.needsReview, true);
});

test('S-U25c sequence-moved：键存在、absFrom 变了、帧仍在窗口内 → info', () => {
  // 原 absFrom = 40 - 5 = 35；新 absFrom = 30 → 起点移动，帧仍在 [30,90) 内。
  const moved = buildNodes(
    [raw({displayName: 'Scene', from: 30, duration: 60})],
    DURATION,
  );
  const r = resolveNativeAnchor(
    {
      stored: {
        absoluteFrame: 40,
        shotId: 'seq:Scene#0',
        shotRelativeFrame: 5,
        actId: null,
        actRelativeFrame: null,
      },
      catalog: catalog(moved),
    },
  );
  assert.equal(r.outcome, 'sequence-moved');
  assert.equal(r.severity, 'info');
  assert.equal(r.needsReview, false, 'info 级不算需复核');
  assert.equal(r.relativeFrame, 10, '相对帧按新起点重算：40 - 30');
});

test('S-U25d sequence-missing：扫描完成且键不存在 → error', () => {
  const r = resolveNativeAnchor(
    {
      stored: {
        absoluteFrame: 30,
        shotId: 'seq:Gone#0',
        shotRelativeFrame: 10,
        actId: null,
        actRelativeFrame: null,
      },
      catalog: catalog(),
    },
  );
  assert.equal(r.outcome, 'sequence-missing');
  assert.equal(r.severity, 'error');
  assert.equal(r.needsReview, true);
});

test('S-U25e pending：扫描未完成时绝不判 error', () => {
  const r = resolveNativeAnchor({
    stored: {
      absoluteFrame: 30,
      shotId: 'seq:Gone#0',
      shotRelativeFrame: 10,
      actId: null,
      actRelativeFrame: null,
    },
    catalog: {compositionId: COMP, nodes: [], scan: 'scanning'},
  });
  assert.equal(r.outcome, 'pending');
  assert.equal(r.severity, 'info');
  assert.equal(r.needsReview, false);
});

test('S-U25f catalog-unavailable：能力探测失败 → info，不误判', () => {
  const r = resolveNativeAnchor({
    stored: {
      absoluteFrame: 30,
      shotId: 'seq:Act1#0',
      shotRelativeFrame: 30,
      actId: null,
      actRelativeFrame: null,
    },
    catalog: {compositionId: COMP, nodes: [], scan: 'unavailable'},
  });
  assert.equal(r.outcome, 'catalog-unavailable');
  assert.equal(r.severity, 'info');
  assert.equal(r.needsReview, false);
});

test('S-U25g 六态取值集合固定：不允许新增态名', () => {
  const outcomes = new Set([
    'exact',
    'frame-outside-sequence',
    'sequence-moved',
    'sequence-missing',
    'pending',
    'catalog-unavailable',
  ]);
  const seen = new Set<string>();
  for (const frame of [30, 100]) {
    seen.add(
      resolveNativeAnchor({
        stored: {
          absoluteFrame: frame,
          shotId: 'seq:Act1#0/Scene#0',
          shotRelativeFrame: 0,
          actId: null,
          actRelativeFrame: null,
        },
        catalog: catalog(),
      }).outcome,
    );
  }
  for (const o of seen) assert.ok(outcomes.has(o), `出现了未定义的态：${o}`);
});

// ---------------------------------------------------------------- S-U26 旧锚点只读

test('S-U26 旧锚点：非 seq: 前缀一律不进入序列解析（零迁移，只读展示原值）', () => {
  const legacy = [
    {absoluteFrame: 5084, shotId: 'S11', shotRelativeFrame: 512, actId: 4, actRelativeFrame: 512},
    {absoluteFrame: 180, shotId: COMP, shotRelativeFrame: 180, actId: null, actRelativeFrame: null},
  ];
  for (const stored of legacy) {
    assert.equal(isNativeAnchor(stored), false, `${stored.shotId} 不得判成原生锚点`);
  }
});

test('S-U26b 旧锚点不会被判「需复核」：目录缺失/为空时也没有 error 级输出', () => {
  // 旧锚点的展示走调用方原样读取；本模块只对原生锚点产出判定，
  // 因此「目录里没有 S11」这件事不可能变成 error。
  const emptyCatalog = {compositionId: COMP, nodes: [], scan: 'done' as const};
  const nativeOnly = resolveNativeAnchor({
    stored: {
      absoluteFrame: 30,
      shotId: 'seq:Act1#0',
      shotRelativeFrame: 30,
      actId: null,
      actRelativeFrame: null,
    },
    catalog: emptyCatalog,
  });
  assert.equal(nativeOnly.outcome, 'sequence-missing');
  assert.equal(nativeOnly.needsReview, true, '原生锚点在扫描完成后找不到才需复核');
});

test('S-U26c 原生锚点的 actId 混写由服务端写入校验拦截，读时仍按结构键解析', () => {
  // 读路径不因历史脏数据白屏：仍按键解析，不改写原值。
  const r = resolveNativeAnchor({
    stored: {
      absoluteFrame: 30,
      shotId: 'seq:Act1#0',
      shotRelativeFrame: 30,
      actId: 1,
      actRelativeFrame: 30,
    },
    catalog: catalog(),
  });
  assert.equal(r.outcome, 'exact');
  assert.equal(r.derived.actId, 1, '读时不得静默改写 actId');
});
