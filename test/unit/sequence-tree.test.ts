/** R11-SEQ-01 序列树纯函数单测（S-U01…S-U20）。
 *
 * 目标模块 `src/shared/sequence-tree.ts` 在 v0.4.0 步骤 2 基线尚不存在，
 * 本文件在未实现时按预期红（`Cannot find module`）。
 *
 * 契约来源：[系统设计 §3.3–§3.7](../../doc/remotion-native-timeline-design.md)、
 * [测试设计 §3.1](../../doc/remotion-native-timeline-test-design.md)。
 *
 * 窗口公式以 §3.5 的**实测表**为准（13/13 浏览器采样）。注意：设计 §3.5 的伪代码
 * 在 trim 上与本表不一致（伪代码把 `from - trim` 当作窗口起点，会把根级 trim 序列
 * 算成 `[0,90)`；实测是 `[10,110)`）。§10.5 明确要求「窗口公式必须包含 §3.5 的 8 组
 * 实测样例」，因此这里只断言实测值，并在测试设计中记录该差异。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNodes,
  localOf,
  visibleAt,
  hitPath,
  sortNodes,
  ladder,
  groupByDepth,
  displayableNodes,
  prevLadderTarget,
  nextLadderTarget,
  type RawSequence,
} from '../../src/shared/sequence-tree.ts';

// ---------------------------------------------------------------- 构造工具

let seq = 0;

/**
 * 构造一条注册表原始序列；默认是普通 `<Sequence>`、可见、rate=1。
 *
 * `parent` 在 `TSequence` 里是**父节点的随机 id**，不是名字。直接写名字会让
 * `buildNodes` 找不到父节点而把子节点当根（窗口全错）。因此这里用
 * `parentName` 声明意图，`tree()` 统一把它解析成真实 id。
 */
type RawSpec = Omit<Partial<RawSequence>, 'parent'> & {
  displayName: string;
  /** 用父节点名字指定父（要求名字唯一）。 */
  parentName?: string;
  /** 用父节点 id 指定父（同名兄弟场景用它）。 */
  parentId?: string;
};

function raw(overrides: RawSpec): RawSequence {
  seq += 1;
  const {parentName, parentId, ...rest} = overrides;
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
  if (parentId !== undefined) node.parent = parentId;
  if (parentName !== undefined) node.parentName = parentName;
  return node;
}

/** 把 `parentName` 解析成父节点的真实 id；名字必须唯一。 */
function tree(list: RawSequence[]): RawSequence[] {
  const byName = new Map<string, RawSequence>();
  const ambiguous = new Set<string>();
  for (const node of list) {
    const name = node.displayName;
    if (byName.has(name)) ambiguous.add(name);
    byName.set(name, node);
  }
  return list.map((node) => {
    const withName = node as RawSequence & {parentName?: string};
    if (withName.parentName === undefined) return node;
    if (ambiguous.has(withName.parentName)) {
      throw new Error(`测试树里父节点名字不唯一：${withName.parentName}（请改用 parentId）`);
    }
    const parent = byName.get(withName.parentName);
    if (!parent) throw new Error(`测试树里找不到父节点：${withName.parentName}`);
    const {parentName: _drop, ...rest} = withName;
    return {...rest, parent: parent.id};
  });
}

/** 取某个显示名的节点（同名只允许一个，重名场景单独断言）。 */
function byName(nodes: ReturnType<typeof buildNodes>, name: string) {
  const found = nodes.filter((n) => n.name === name);
  assert.equal(found.length, 1, `期望唯一节点 ${name}，实际 ${found.length}`);
  return found[0];
}

const COMP = 1000;

// ---------------------------------------------------------------- S-U01…S-U12 绝对窗口（§3.5 实测表）

/** §3.5 实测表：每个用例给出原始树与期望的 [absFrom, absEnd)。 */
const WINDOW_CASES: Array<{
  id: string;
  label: string;
  raw: RawSequence[];
  comp?: number;
  expect: Record<string, [number, number]>;
}> = [
  {
    id: 'S-U01',
    label: '平级 from=10 dur=100',
    raw: tree([raw({displayName: 'Plain', from: 10, duration: 100})]),
    expect: {Plain: [10, 110]},
  },
  {
    id: 'S-U02',
    label: '倍速 from=10 dur=50 rate=2（源码 100 帧）',
    raw: tree([
      raw({displayName: 'Fast', from: 10, duration: 50, sequencePlaybackRate: 2}),
    ]),
    expect: {Fast: [10, 60]},
  },
  {
    id: 'S-U03',
    label: '慢放 from=10 dur=200 rate=0.5（源码 100 帧）',
    raw: tree([
      raw({displayName: 'Slow', from: 10, duration: 200, sequencePlaybackRate: 0.5}),
    ]),
    expect: {Slow: [10, 210]},
  },
  {
    id: 'S-U04',
    label: 'trim 平移：窗口不从 trim 处开始',
    raw: tree([raw({displayName: 'Trimmed', from: 10, duration: 100, trimBefore: 20})]),
    expect: {Trimmed: [10, 110]},
  },
  {
    id: 'S-U05',
    label: '父 trim 裁子：父 from=30 dur=50 trim=10，子 from=5 dur=10',
    raw: tree([
      raw({displayName: 'Parent', from: 30, duration: 50, trimBefore: 10}),
      raw({displayName: 'Child', from: 5, duration: 10, parentName: 'Parent'}),
    ]),
    expect: {Parent: [30, 80], Child: [30, 35]},
  },
  {
    id: 'S-U06',
    label: '父 trim 不裁子：父 from=50 dur=100 trim=20，子 from=10 dur=20',
    raw: tree([
      raw({displayName: 'Parent', from: 50, duration: 100, trimBefore: 20}),
      raw({displayName: 'Child', from: 10, duration: 20, parentName: 'Parent'}),
    ]),
    expect: {Parent: [50, 150], Child: [50, 60]},
  },
  {
    id: 'S-U07',
    label: '嵌套倍速：父 from=20 dur=30 rate=2，子 from=10 dur=40 rate=0.5',
    raw: tree([
      raw({displayName: 'Parent', from: 20, duration: 30, sequencePlaybackRate: 2}),
      raw({
        displayName: 'Child',
        from: 10,
        duration: 40,
        sequencePlaybackRate: 0.5,
        parentName: 'Parent',
      }),
    ]),
    expect: {Parent: [20, 50], Child: [25, 45]},
  },
  {
    id: 'S-U08',
    label: 'Series 两段：父 from=90 dur=100 rate=2，段 dur=40 / 60',
    raw: tree([
      // Series 父 rate=2：父时钟长度 50（源码 100 帧），绝对窗口 [90,140)。
      raw({displayName: 'Acts', from: 90, duration: 50, sequencePlaybackRate: 2}),
      raw({displayName: 'First', from: 0, duration: 40, parentName: 'Acts', isInsideSeries: true}),
      raw({displayName: 'Second', from: 40, duration: 60, parentName: 'Acts', isInsideSeries: true}),
    ]),
    expect: {Acts: [90, 140], First: [90, 110], Second: [110, 140]},
  },
  {
    id: 'S-U09',
    label: '合成截断：from=200 dur=20，合成 240 帧',
    raw: tree([raw({displayName: 'Tail', from: 200, duration: 20})]),
    comp: 240,
    expect: {Tail: [200, 220]},
  },
  {
    id: 'S-U10',
    label: '深层 1 帧：L1 100/100 → L2 10/80 → L3 5/1',
    raw: tree([
      raw({displayName: 'L1', from: 100, duration: 100}),
      raw({displayName: 'L2', from: 10, duration: 80, parentName: 'L1'}),
      raw({displayName: 'L3', from: 5, duration: 1, parentName: 'L2'}),
    ]),
    expect: {L1: [100, 200], L2: [110, 190], L3: [115, 116]},
  },
  {
    id: 'S-U11',
    label: '分数帧起点：父 rate=2，子 from=5 dur=10',
    raw: tree([
      // 父 rate=2：父时钟长度 50（源码 100 帧）→ 绝对 [0,50)。
      raw({displayName: 'Parent', from: 0, duration: 50, sequencePlaybackRate: 2}),
      raw({displayName: 'Child', from: 5, duration: 10, parentName: 'Parent'}),
    ]),
    expect: {Parent: [0, 50], Child: [3, 8]},
  },
  {
    id: 'S-U12',
    label: '右端必须 ceil：dur=60 的右端是 60 而不是 59',
    raw: tree([raw({displayName: 'Exact', from: 0, duration: 60})]),
    expect: {Exact: [0, 60]},
  },
];

for (const c of WINDOW_CASES) {
  test(`${c.id} 绝对窗口：${c.label}`, () => {
    const nodes = buildNodes(c.raw, c.comp ?? COMP);
    for (const [name, [absFrom, absEnd]] of Object.entries(c.expect)) {
      const node = byName(nodes, name);
      assert.equal(node.absFrom, absFrom, `${name} absFrom`);
      assert.equal(node.absFrom + node.absDuration, absEnd, `${name} absEnd`);
    }
  });
}

test('S-U13 合成截断：absDuration 被父窗口/合成长度裁掉时小于声明时长', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Parent', from: 0, duration: 100}),
      raw({displayName: 'Overflow', from: 80, duration: 50, parentName: 'Parent'}),
    ]),
    COMP,
  );
  const child = byName(nodes, 'Overflow');
  assert.equal(child.absFrom, 80);
  assert.equal(child.absDuration, 20, '应被父窗口裁到 [80,100)');
  assert.equal(child.duration, 50, '原始父时钟长度保留供调试');
  assert.equal(child.content, 50, 'content = duration × rate');
});

// ---------------------------------------------------------------- S-U14 局部时钟（F12 实测）

test('S-U14 localOf：与 Player 的 getCurrentFrame 同源（trim 平移局部时钟）', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Shift', from: 50, duration: 100, trimBefore: 20}),
      raw({
        displayName: 'Child',
        from: 10,
        duration: 20,
        parentName: 'Shift',
      }),
    ]),
    COMP,
  );
  // F12 实测：from=50, trim=20 的序列在绝对帧 0 返回 -30，在绝对帧 30 返回 0。
  assert.equal(localOf(nodes, byName(nodes, 'Shift').key, 0), -30);
  assert.equal(localOf(nodes, byName(nodes, 'Shift').key, 30), 0);
  // 子序列：父局部帧 30 - 子 from 10 = 20（子 trim=0）
  const childKey = byName(nodes, 'Child').key;
  assert.equal(localOf(nodes, childKey, 60), 20);
  assert.equal(localOf(nodes, childKey, 70), 30);
});

// ---------------------------------------------------------------- S-U15 可见性

test('S-U15 visibleAt：窗口半开、父子交集；隐藏与媒体节点仍参与可见性判定', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Root', from: 10, duration: 20}),
      raw({displayName: 'Hidden', from: 0, duration: 5, parentName: 'Root', showInTimeline: false}),
      raw({displayName: 'Pic', type: 'image', from: 5, duration: 20, parentName: 'Root'}),
    ]),
    COMP,
  );
  // Root [10,30)、Hidden(子) [10,15)、Pic(子,媒体) [15,30)
  const names = (abs: number) => visibleAt(nodes, abs).map((n) => n.name);
  assert.deepEqual(names(9), []);
  assert.deepEqual(names(10).sort(), ['Hidden', 'Root']);
  assert.deepEqual(names(14).sort(), ['Hidden', 'Root']);
  assert.deepEqual(names(15).sort(), ['Pic', 'Root'], 'Hidden 右端开区间，15 帧起不可见');
  assert.deepEqual(names(29).sort(), ['Pic', 'Root']);
  assert.deepEqual(names(30), [], '右端是开区间');
});

// ---------------------------------------------------------------- S-U16 结构键

test('S-U16 结构键：父链 + 同名序号；转义 / 与 #；空白折叠；空名兜底', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Act2', id: 'act2', from: 0, duration: 100}),
      raw({displayName: 'Gear', from: 0, duration: 40, parentId: 'act2'}),
      raw({displayName: 'Gear', from: 40, duration: 60, parentId: 'act2'}),
      raw({displayName: 'A/B#C', from: 0, duration: 10}),
      raw({displayName: '  spaced   name  ', from: 20, duration: 10}),
      raw({displayName: '', from: 40, duration: 10}),
    ]),
    COMP,
  );
  const keys = nodes.map((n) => n.key).sort();
  assert.ok(keys.includes('Act2#0'), `缺少根键 Act2#0：${keys}`);
  assert.ok(keys.includes('Act2#0/Gear#0'), `缺少 Act2#0/Gear#0：${keys}`);
  assert.ok(keys.includes('Act2#0/Gear#1'), `缺少 Act2#0/Gear#1：${keys}`);
  assert.ok(keys.includes('A%2FB%23C#0'), `转义不符：${keys}`);
  assert.ok(keys.includes('spaced name#0'), `空白折叠不符：${keys}`);
  assert.ok(keys.includes('未命名序列#0'), `空名兜底不符：${keys}`);

  // 同名序号按 (absFrom, absDuration) 排序：先开始的是 #0。
  const gears = nodes.filter((n) => n.name === 'Gear');
  assert.equal(gears.find((n) => n.absFrom === 0)!.key, 'Act2#0/Gear#0');
  assert.equal(gears.find((n) => n.absFrom === 40)!.key, 'Act2#0/Gear#1');
});

test('S-U16b 结构键长度上限 200：超长名截断并以 … 结尾', () => {
  const long = 'x'.repeat(260);
  const nodes = buildNodes(tree([raw({displayName: long, from: 0, duration: 10})]), COMP);
  const key = nodes[0].key;
  assert.ok(key.length <= 200, `键长 ${key.length} 超过 200`);
  assert.ok(key.endsWith('…'), `截断后应以 … 结尾：${key.slice(-8)}`);
});

test('S-U16c 结构键稳定：注册表顺序变化不改变键', () => {
  const a = buildNodes(
    tree([
      raw({displayName: 'A', from: 0, duration: 10}),
      raw({displayName: 'B', from: 10, duration: 10}),
    ]),
    COMP,
  );
  const b = buildNodes(
    tree([
      raw({displayName: 'B', from: 10, duration: 10}),
      raw({displayName: 'A', from: 0, duration: 10}),
    ]),
    COMP,
  );
  const keyOf = (nodes: ReturnType<typeof buildNodes>, name: string) =>
    nodes.find((n) => n.name === name)!.key;
  assert.equal(keyOf(a, 'A'), keyOf(b, 'A'));
  assert.equal(keyOf(a, 'B'), keyOf(b, 'B'));
});

// ---------------------------------------------------------------- S-U17 隐藏节点压平 / 媒体

test('S-U17 隐藏节点：自身不进入大纲，子节点压平到最近可见祖先并保留 hiddenAncestors', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Hidden', from: 10, duration: 30, showInTimeline: false}),
      raw({displayName: 'Child', from: 5, duration: 10, parentName: 'Hidden'}),
      raw({displayName: 'Deep', from: 0, duration: 5, parentName: 'Child'}),
    ]),
    COMP,
  );
  const hidden = byName(nodes, 'Hidden');
  const child = byName(nodes, 'Child');
  const deep = byName(nodes, 'Deep');
  assert.equal(hidden.showInTimeline, false);
  assert.equal(hidden.depth, 0);
  assert.equal(child.depth, 0, '隐藏父被压平：子节点显示层级回到 0');
  assert.deepEqual(child.hiddenAncestors, ['Hidden']);
  assert.ok(child.key.startsWith('Hidden#0/'), `键仍保留结构父链：${child.key}`);
  assert.equal(deep.depth, 1, '深度按可见祖先重新计算');
  assert.deepEqual(deep.hiddenAncestors, ['Hidden']);
});

test('S-U17b 媒体节点：kind=media、不进入命中路径，最内层回退到父序列', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Act', from: 0, duration: 100}),
      raw({displayName: '<Img>', type: 'image', from: 10, duration: 50, parentName: 'Act'}),
    ]),
    COMP,
  );
  const media = byName(nodes, '<Img>');
  assert.equal(media.kind, 'media');
  const path = hitPath(nodes, 20);
  assert.deepEqual(path.map((n) => n.name), ['Act'], '媒体不参与链');
});

// ---------------------------------------------------------------- S-U17c…S-U17f 透明包装壳压平

test('S-U17c <AbsoluteFill> 默认压平：自身 showInTimeline=false，子序列 depth 上移且窗口不变', () => {
  const wrapped = buildNodes(
    tree([
      raw({displayName: '<AbsoluteFill>', from: 0, duration: 100}),
      raw({displayName: 'Act1', from: 0, duration: 90, parentName: '<AbsoluteFill>'}),
      raw({displayName: 'Act2', from: 90, duration: 10, parentName: '<AbsoluteFill>'}),
    ]),
    COMP,
  );
  const wrapper = byName(wrapped, '<AbsoluteFill>');
  assert.equal(wrapper.showInTimeline, false, '透明包装壳必须按 showInTimeline=false 参与展示');
  assert.equal(wrapper.kind, 'sequence', '结构性名字仍按 sequence 处理');

  const act1 = byName(wrapped, 'Act1');
  const act2 = byName(wrapped, 'Act2');
  assert.equal(act1.depth, 0, '压平后子序列层级回到 0');
  assert.equal(act2.depth, 0);
  assert.deepEqual(act1.hiddenAncestors, ['<AbsoluteFill>'], '记录被压平的隐藏祖先');
  assert.ok(act1.key.startsWith('<AbsoluteFill>#0/'), `结构键仍保留父链：${act1.key}`);
  assert.equal(act1.structuralParentKey, wrapper.key, '结构父键仍指向包装壳（局部帧用）');

  // 窗口继承：与「没有包装壳」的平级树完全一致。
  const flat = buildNodes(
    tree([
      raw({displayName: 'Act1', from: 0, duration: 90}),
      raw({displayName: 'Act2', from: 90, duration: 10}),
    ]),
    COMP,
  );
  const flatAct1 = byName(flat, 'Act1');
  assert.equal(act1.absFrom, flatAct1.absFrom);
  assert.equal(act1.absDuration, flatAct1.absDuration);
  assert.equal(localOf(wrapped, act1.key, 45), localOf(flat, flatAct1.key, 45), '局部帧映射不变');

  // 大纲/时间轴/阶梯只看到两个真实分镜。
  assert.deepEqual(
    displayableNodes(wrapped).map((n) => n.name).sort(),
    ['Act1', 'Act2'],
  );
});

test('S-U17d 媒体包装壳（<Img>/<Video>/<Audio> 与 type=image|video|audio）默认压平', () => {
  const cases: Array<{name: string; type: RawSequence['type']}> = [
    {name: '<Img>', type: 'image'},
    {name: '<Video>', type: 'video'},
    {name: '<Audio>', type: 'audio'},
    {name: 'cover.png', type: 'image'},
    {name: 'clip.mp4', type: 'video'},
    {name: 'bgm.mp3', type: 'audio'},
    // 注册表 `type` 仍是 `sequence` 时，按默认名识别（另一条判定路径）。
    {name: '<Img>', type: 'sequence'},
    {name: '<Video>', type: 'sequence'},
    {name: '<Audio>', type: 'sequence'},
  ];
  for (const c of cases) {
    const nodes = buildNodes(
      tree([raw({displayName: c.name, type: c.type, from: 10, duration: 20})]),
      COMP,
    );
    const node = nodes[0];
    assert.equal(node.showInTimeline, false, `${c.name}（type=${c.type}）应默认压平`);
    assert.deepEqual(displayableNodes(nodes), [], `${c.name} 不得进入大纲/时间轴`);
  }
  // `type` 非 `sequence` 时 kind 为 media；仅靠默认名识别时 kind 保持 sequence。
  assert.equal(
    buildNodes(tree([raw({displayName: 'cover.png', type: 'image'})]), COMP)[0].kind,
    'media',
  );
  assert.equal(
    buildNodes(tree([raw({displayName: '<Img>', type: 'sequence'})]), COMP)[0].kind,
    'sequence',
  );
});

test('S-U17e 媒体包装下的子序列上移：窗口与局部时钟保持结构父链', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: '<Video>', type: 'video', from: 20, duration: 60}),
      raw({displayName: 'Overlay', from: 10, duration: 20, parentName: '<Video>'}),
    ]),
    COMP,
  );
  const overlay = byName(nodes, 'Overlay');
  assert.equal(overlay.depth, 0, '媒体壳被压平后子序列回到 0 层');
  assert.deepEqual(overlay.hiddenAncestors, ['<Video>']);
  assert.equal(overlay.absFrom, 30, '子窗口 = 媒体壳起点 + from');
  assert.equal(overlay.absDuration, 20);
  assert.equal(localOf(nodes, overlay.key, 35), 5, '局部帧仍按结构父链换算');
  assert.deepEqual(displayableNodes(nodes).map((n) => n.name), ['Overlay']);
});

test('S-U17f 用户显式命名的序列不被误压平（含 <AbsoluteFill name="CustomBg">）', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'CustomBg', from: 0, duration: 100}),
      raw({displayName: 'Child', from: 10, duration: 20, parentName: 'CustomBg'}),
      raw({displayName: 'Plain', from: 0, duration: 50}),
    ]),
    COMP,
  );
  const custom = byName(nodes, 'CustomBg');
  assert.equal(custom.showInTimeline, true, '显式命名的 <AbsoluteFill> 不是透明壳');
  assert.equal(byName(nodes, 'Child').depth, 1, '显式命名的父保留层级');
  assert.equal(byName(nodes, 'Plain').showInTimeline, true);
  assert.deepEqual(
    displayableNodes(nodes).map((n) => n.name).sort(),
    ['Child', 'CustomBg', 'Plain'],
  );
});

// ---------------------------------------------------------------- S-U18 命中路径

test('S-U18 hitPath：根在前、最内层在后；间隙为空；重叠取后开始者', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Outer', from: 0, duration: 100}),
      raw({displayName: 'Inner', from: 20, duration: 40, parentName: 'Outer'}),
    ]),
    COMP,
  );
  assert.deepEqual(hitPath(nodes, 30).map((n) => n.name), ['Outer', 'Inner']);
  assert.deepEqual(hitPath(nodes, 10).map((n) => n.name), ['Outer']);
  assert.deepEqual(hitPath(nodes, 200), []);

  // 兄弟重叠：A [10,50)、B [40,80)，帧 45 两者都可见 → 取后开始的 B。
  const overlap = buildNodes(
    tree([
      raw({displayName: 'A', from: 10, duration: 40}),
      raw({displayName: 'B', from: 40, duration: 40}),
    ]),
    COMP,
  );
  assert.deepEqual(hitPath(overlap, 45).map((n) => n.name), ['B']);
  assert.deepEqual(hitPath(overlap, 20).map((n) => n.name), ['A']);
});

test('S-U18b hitPath：隐藏节点不进入路径，其可见子节点成为链根', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Hidden', from: 0, duration: 100, showInTimeline: false}),
      raw({displayName: 'Child', from: 10, duration: 20, parentName: 'Hidden'}),
    ]),
    COMP,
  );
  assert.deepEqual(hitPath(nodes, 15).map((n) => n.name), ['Child']);
});

// ---------------------------------------------------------------- S-U19 排序 / 阶梯

test('S-U19 sortNodes：扁平比较器 (absFrom → absDuration → 名称 → 结构键)', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Late', from: 60, duration: 10}),
      raw({displayName: 'EarlyB', from: 10, duration: 20}),
      raw({displayName: 'EarlyA', from: 10, duration: 20}),
      raw({displayName: 'Long', from: 10, duration: 40}),
      raw({displayName: 'ChildLate', from: 15, duration: 5, parentName: 'EarlyA'}),
      raw({displayName: 'ChildEarly', from: 5, duration: 5, parentName: 'EarlyA'}),
    ]),
    COMP,
  );
  // 扁平比较：absFrom 相同时先比 absDuration，再比名称。
  //   EarlyA(10,20) / EarlyB(10,20) / Long(10,50) / ChildEarly(15,5) /
  //   ChildLate(25,5) / Late(60,10)
  const order = sortNodes(nodes).map((n) => n.name);
  assert.deepEqual(order, [
    'EarlyA',
    'EarlyB',
    'Long',
    'ChildEarly',
    'ChildLate',
    'Late',
  ], `扁平排序不符：${JSON.stringify(order)}`);

  // 树形渲染由 parentKey 决定（不是把扁平顺序当树序），S-U20 覆盖。
  assert.equal(nodes.find((n) => n.name === 'ChildEarly')!.parentKey, nodes.find((n) => n.name === 'EarlyA')!.key);
});

test('S-U19b ladder：只含叶序列，按 absFrom 升序，排除隐藏与媒体', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Act', from: 0, duration: 100}),
      raw({displayName: 'LeafA', from: 0, duration: 40, parentName: 'Act'}),
      raw({displayName: 'LeafB', from: 40, duration: 60, parentName: 'Act'}),
      raw({displayName: 'HiddenLeaf', from: 100, duration: 10, showInTimeline: false}),
      raw({displayName: 'Pic', type: 'image', from: 120, duration: 10}),
    ]),
    COMP,
  );
  assert.deepEqual(ladder(nodes).map((n) => n.name), ['LeafA', 'LeafB']);
});

test('S-U20 groupByDepth：depth≥2 全部收敛到第 3 行', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'L0', from: 0, duration: 100}),
      raw({displayName: 'L1', from: 0, duration: 100, parentName: 'L0'}),
      raw({displayName: 'L2', from: 0, duration: 100, parentName: 'L1'}),
      raw({displayName: 'L3', from: 0, duration: 100, parentName: 'L2'}),
    ]),
    COMP,
  );
  const rows = groupByDepth(nodes);
  assert.equal(rows.length, 3, '最多 3 行');
  assert.deepEqual(rows[0].nodes.map((n) => n.name), ['L0']);
  assert.deepEqual(rows[1].nodes.map((n) => n.name), ['L1']);
  assert.deepEqual(rows[2].nodes.map((n) => n.name).sort(), ['L2', 'L3']);
  assert.deepEqual(rows.map((r) => r.depth), [0, 1, 2]);
});

// ---------------------------------------------------------------- S-U21 组/段两级跳转

test('S-U21 组跳转：顶层序列阶梯的上一组/下一组边界', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'G1', from: 0, duration: 100}),
      raw({displayName: 'G1Leaf', from: 10, duration: 20, parentName: 'G1'}),
      raw({displayName: 'G2', from: 100, duration: 100}),
      raw({displayName: 'G2Leaf', from: 0, duration: 50, parentName: 'G2'}),
    ]),
    COMP,
  );
  assert.equal(prevLadderTarget(nodes, 0, 'group'), null, '首组起点上一组禁用');
  assert.equal(nextLadderTarget(nodes, 0, 'group'), 100);
  assert.equal(prevLadderTarget(nodes, 50, 'group'), 0, '组内回本组起点');
  assert.equal(prevLadderTarget(nodes, 100, 'group'), 0, '组起点回上一组起点');
  assert.equal(nextLadderTarget(nodes, 100, 'group'), null, '末组下一组禁用');
  assert.equal(prevLadderTarget(nodes, 250, 'group'), 100, '组外回上一组起点');
  assert.equal(nextLadderTarget(nodes, 250, 'group'), null);
});

test('S-U21b 段跳转：叶序列阶梯的上一段/下一段边界（含 1 帧段）', () => {
  const nodes = buildNodes(
    tree([
      raw({displayName: 'Act', from: 0, duration: 100}),
      raw({displayName: 'A', from: 0, duration: 40, parentName: 'Act'}),
      raw({displayName: 'Beat', from: 40, duration: 1, parentName: 'Act'}),
      raw({displayName: 'B', from: 41, duration: 59, parentName: 'Act'}),
    ]),
    COMP,
  );
  assert.equal(prevLadderTarget(nodes, 0, 'segment'), null);
  assert.equal(nextLadderTarget(nodes, 0, 'segment'), 40);
  assert.equal(prevLadderTarget(nodes, 40, 'segment'), 0);
  assert.equal(prevLadderTarget(nodes, 41, 'segment'), 40, '1 帧段也是独立一段');
  assert.equal(nextLadderTarget(nodes, 40, 'segment'), 41);
  assert.equal(nextLadderTarget(nodes, 41, 'segment'), null);
  assert.equal(prevLadderTarget(nodes, 99, 'segment'), 41);
});

test('S-U22 空目录：所有派生函数返回空/ null，不抛错', () => {
  const nodes = buildNodes([], COMP);
  assert.deepEqual(nodes, []);
  assert.deepEqual(visibleAt(nodes, 0), []);
  assert.deepEqual(hitPath(nodes, 0), []);
  assert.deepEqual(ladder(nodes), []);
  assert.deepEqual(groupByDepth(nodes), []);
  assert.equal(prevLadderTarget(nodes, 0, 'group'), null);
  assert.equal(nextLadderTarget(nodes, 0, 'segment'), null);
});
