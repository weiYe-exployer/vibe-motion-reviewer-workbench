/** MD-01..08 + 契约 §4（R6.3）；v0.4.0 按 R11-SEQ-05 演进。
 *
 * 演进口径（[系统设计 §6.1 / §10.1](../../doc/remotion-native-timeline-design.md)、
 * [裁决 U10](../../doc/remotion-native-timeline-design.md#141-指挥官裁决2026-12-02已冻结)）：
 * - `RenderOptions.timelines` → `compositionFps`（时间轴退役，MD 只需要 fps）；
 * - `effectiveShotId` 删除：分组直接用落盘的 `shotId`（原生锚点就是结构键）；
 * - 分组顺序：合成注册顺序 → 组内首帧 → `shotId` 字典序；
 * - fps 兜底链：`compositionFps[compositionId]` → `defaultFps` → 30；
 * - 旧锚点原样分组、**不再**出现「需人工复核」（时间轴已退役，无从复核）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  escapeMdInline,
  renderFeedbackMd,
} from '../../src/shared/feedback-md.ts';
import {makeNote, makeFingerprint, makeAnchor} from './helpers.ts';

/** 原生序列锚点：`seq:` + 结构键，`actId` 恒 null（裁决 U3/U4）。 */
function nativeAnchor(absoluteFrame: number, key: string, absFrom = 0) {
  return {
    absoluteFrame,
    shotId: `seq:${key}`,
    shotRelativeFrame: absoluteFrame - absFrom,
    actId: null,
    actRelativeFrame: null,
  };
}

test('MD-01 空输入：有标题与「暂无意见」，无数据行', () => {
  const md = renderFeedbackMd([]);
  assert.match(md, /# 审阅意见/);
  assert.match(md, /暂无意见/);
  assert.doesNotMatch(md, /^### /m);
});

test('MD-02 整帧意见（fingerprint:null）：标注「整帧」，不渲染元素/CSS 路径/包围盒', () => {
  const md = renderFeedbackMd([makeNote({fingerprint: null})]);
  assert.match(md, /- 元素：整帧/);
  assert.doesNotMatch(md, /- CSS 路径：/);
  assert.doesNotMatch(md, /- 包围盒：/);
  assert.doesNotMatch(md, /- 源码位置：/);
});

test('MD-03 带指纹意见：源码位置、元素、CSS 路径、包围盒、原文五类信息齐全', () => {
  const note = makeNote({
    fingerprint: makeFingerprint({text: '初级视觉皮层 V1'}),
    text: '圆圈没套住缺块',
  });
  const md = renderFeedbackMd([note], {compositionFps: {'HowWeSee-16x9': 30}});
  assert.match(md, /- 源码位置：`\/proj\/src\/episode\/CentralVisionExplainer\.tsx:534:12`/);
  assert.match(md, /- 元素：`circle`/);
  assert.match(md, /- CSS 路径：`svg:nth-child\(1\)/);
  assert.match(md, /- 包围盒：x=100 y=200 width=40 height=40/);
  assert.match(md, /- 意见：圆圈没套住缺块/);
});

test('MD-03b 指纹含文本时输出「文本」行；sourceLocation 为 null 时不出现源码位置行', () => {
  const md = renderFeedbackMd([
    makeNote({fingerprint: makeFingerprint({text: '初级视觉皮层 V1', sourceLocation: null})}),
  ]);
  assert.match(md, /- 文本：「初级视觉皮层 V1」/);
  assert.doesNotMatch(md, /- 源码位置：/);
});

test('MD-04 原生锚点：分组标题显示结构键原文，组内按帧号升序', () => {
  const early = makeNote({
    id: 'n-a',
    frameAnchor: nativeAnchor(300, 'Act1#0/Gear#0'),
    text: '序列内早',
  });
  const late = makeNote({
    id: 'n-b',
    frameAnchor: nativeAnchor(340, 'Act1#0/Gear#0'),
    text: '序列内晚',
  });
  const md = renderFeedbackMd([late, early], {compositionFps: {'HowWeSee-16x9': 30}});
  assert.match(md, /^## HowWeSee-16x9 · seq:Act1#0\/Gear#0 · 2 条$/m);
  const idxEarly = md.indexOf('- 帧：300');
  const idxLate = md.indexOf('- 帧：340');
  assert.ok(idxEarly >= 0 && idxLate > idxEarly, '组内按帧号升序');
});

test('MD-04b 旧锚点原样分组：不因时间轴退役而被改写或标需复核', () => {
  const legacy = makeNote({
    id: 'n-legacy',
    frameAnchor: makeAnchor({absoluteFrame: 5084, shotId: 'S11', shotRelativeFrame: 512, actId: 4, actRelativeFrame: 512}),
    text: '旧锚点意见',
  });
  const md = renderFeedbackMd([legacy]);
  assert.match(md, /^## HowWeSee-16x9 · S11 · 1 条$/m, '旧锚点必须按原 shotId 分组');
  assert.doesNotMatch(md, /需人工复核/, '时间轴已退役，旧锚点不得再被判需复核');
  assert.match(md, /- 帧：5084/);
});

test('MD-04c 分组顺序：合成注册顺序 → 组内首帧 → shotId 字典序', () => {
  const a = makeNote({
    id: 'n-1',
    compositionId: 'Comp-B',
    frameAnchor: nativeAnchor(100, 'Z#0'),
    text: 'B 组',
  });
  const b = makeNote({
    id: 'n-2',
    compositionId: 'Comp-A',
    frameAnchor: nativeAnchor(500, 'Y#0'),
    text: 'A 后组',
  });
  const c = makeNote({
    id: 'n-3',
    compositionId: 'Comp-A',
    frameAnchor: nativeAnchor(10, 'X#0'),
    text: 'A 前组',
  });
  const d = makeNote({
    id: 'n-4',
    compositionId: 'Comp-A',
    frameAnchor: nativeAnchor(10, 'W#0'),
    text: 'A 同帧前组',
  });
  // compositionFps 的键序即合成注册顺序：Comp-A 先于 Comp-B。
  const md = renderFeedbackMd([a, b, c, d], {
    compositionFps: {'Comp-A': 30, 'Comp-B': 30},
  });
  const order = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(order, [
    'Comp-A · seq:W#0 · 1 条',
    'Comp-A · seq:X#0 · 1 条',
    'Comp-A · seq:Y#0 · 1 条',
    'Comp-B · seq:Z#0 · 1 条',
  ], `分组顺序不符：${JSON.stringify(order)}`);
});

test('MD-04d 未在 compositionFps 中登记的合成排在有登记的之后（保持幂等）', () => {
  const known = makeNote({id: 'n-k', compositionId: 'Known', frameAnchor: nativeAnchor(50, 'A#0')});
  const unknown = makeNote({id: 'n-u', compositionId: 'Zeta', frameAnchor: nativeAnchor(5, 'B#0')});
  const md = renderFeedbackMd([unknown, known], {compositionFps: {Known: 30}});
  const order = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(order, ['Known · seq:A#0 · 1 条', 'Zeta · seq:B#0 · 1 条']);
});

test('MD-05 文本含 | 与换行：不破坏结构，| 转义、换行转 <br>', () => {
  const note = makeNote({text: '第一行|带竖线\n第二行'});
  const md = renderFeedbackMd([note]);
  assert.match(md, /第一行\\\|带竖线<br>第二行/);
  const heading = md.split('\n').find((l) => l.startsWith('### '))!;
  assert.ok(!heading.includes('\n'));
});

test('MD-06 10000 字文本：全文保留不截断', () => {
  const long = '测'.repeat(10000);
  const md = renderFeedbackMd([makeNote({text: long})]);
  assert.ok(md.includes(long), '长文本应完整出现');
});

test('MD-07 幂等：同输入 + 同 srcHash 两次渲染字节相同', () => {
  const notes = [
    makeNote({id: 'b', frameAnchor: nativeAnchor(500, 'B#0')}),
    makeNote({id: 'a', frameAnchor: nativeAnchor(460, 'A#0')}),
  ];
  const opts = {compositionFps: {'HowWeSee-16x9': 30}, srcHash: 'deadbeef'};
  const one = renderFeedbackMd(notes, opts);
  const two = renderFeedbackMd([...notes].reverse(), opts);
  assert.equal(one, two);
  assert.ok(one.startsWith('<!-- vibe-review src=deadbeef -->'), 'srcHash 写首行');
});

test('MD-07b 不传 srcHash 时首行不是注释', () => {
  const md = renderFeedbackMd([makeNote()]);
  assert.ok(!md.startsWith('<!--'));
  assert.ok(md.startsWith('# 审阅意见'));
});

test('MD-08 时间码：5084 @30fps → 02:49.14', () => {
  assert.equal(formatTimecode(5084, 30), '02:49.14');
  assert.equal(formatTimecode(0, 30), '00:00.00');
  assert.equal(formatTimecode(29, 30), '00:00.29');
  assert.equal(formatTimecode(30, 30), '00:01.00');
  assert.equal(formatTimecode(7395, 30), '04:06.15');
});

test('MD 补充：合成级锚点显示「合成级（绝对帧 N）」', () => {
  const note = makeNote({
    frameAnchor: makeAnchor({
      shotId: 'HowWeSee-16x9',
      shotRelativeFrame: 5084,
      actId: null,
      actRelativeFrame: null,
    }),
  });
  const md = renderFeedbackMd([note]);
  assert.match(md, /- 锚定：合成级/);
  assert.match(md, /5084/);
});

test('MD 补充：fps 兜底链 compositionFps → defaultFps → 30', () => {
  const note = makeNote({frameAnchor: makeAnchor({absoluteFrame: 60})});
  const withComposition = renderFeedbackMd([note], {compositionFps: {'HowWeSee-16x9': 60}});
  assert.match(withComposition, /（00:01\.00）/, '60fps 下 60 帧 = 1 秒');

  const withDefault = renderFeedbackMd([note], {defaultFps: 60});
  assert.match(withDefault, /（00:01\.00）/, 'defaultFps 兜底');

  const fallback = renderFeedbackMd([note]);
  assert.match(fallback, /（00:02\.00）/, '都没有时兜底 30fps');
});

test('MD 补充：agentReply 存在时输出回复行', () => {
  const md = renderFeedbackMd([makeNote({agentReply: '已修正'})]);
  assert.match(md, /- Agent 回复：已修正/);
});

test('MD 补充：escapeMdInline 只转义 | 与换行，不动其它字符', () => {
  assert.equal(escapeMdInline('a|b\nc'), 'a\\|b<br>c');
  assert.equal(escapeMdInline('普通中文 · `code`'), '普通中文 · `code`');
});

// ---------------------------------------------------------------------------
// 回归（总指挥裁决 2026-11-30）：跨合成同名镜头必须按 (compositionId, shotId) 分组，
// 且输出中可区分合成。
// ---------------------------------------------------------------------------

test('MD-REGRESSION 两个合成都有 shotId=S11：必须分成两组且标题可区分合成', () => {
  const a = makeNote({
    id: 'note-main',
    compositionId: 'HowWeSee-16x9',
    frameAnchor: makeAnchor({absoluteFrame: 4600}),
    text: '主片意见',
  });
  const b = makeNote({
    id: 'note-scene',
    compositionId: 'Scene-S4',
    frameAnchor: makeAnchor({absoluteFrame: 100}),
    text: '分幕意见',
  });
  const md = renderFeedbackMd([a, b], {compositionFps: {'HowWeSee-16x9': 30, 'Scene-S4': 30}});

  const blocks: Array<{heading: string; body: string}> = [];
  let current: {heading: string; body: string} | null = null;
  for (const line of md.split('\n')) {
    if (line.startsWith('## ')) {
      current = {heading: line, body: ''};
      blocks.push(current);
    } else if (current) {
      current.body += line + '\n';
    }
  }

  assert.equal(blocks.length, 2, `期望按合成拆成 2 组，实际 ${blocks.length} 组：\n${md}`);

  const mainBlock = blocks.find((bl) => bl.heading.includes('HowWeSee-16x9'));
  const sceneBlock = blocks.find((bl) => bl.heading.includes('Scene-S4'));
  assert.ok(mainBlock, `找不到标题含 HowWeSee-16x9 的分组：\n${md}`);
  assert.ok(sceneBlock, `找不到标题含 Scene-S4 的分组：\n${md}`);
  assert.notEqual(mainBlock!.heading, sceneBlock!.heading, '两组合并成了同一个标题');

  assert.match(mainBlock!.body, /主片意见/);
  assert.doesNotMatch(mainBlock!.body, /分幕意见/, '主片组混入了分幕意见');
  assert.match(sceneBlock!.body, /分幕意见/);
  assert.doesNotMatch(sceneBlock!.body, /主片意见/, '分幕组混入了主片意见');
});
