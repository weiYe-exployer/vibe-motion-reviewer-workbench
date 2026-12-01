/** MD-01..08 + 契约 §4（R6.3）。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  escapeMdInline,
  renderFeedbackMd,
} from '../../src/shared/feedback-md.ts';
import type {Timeline} from '../../src/shared/frame-anchor.ts';
import {makeNote, makeFingerprint, makeAnchor} from './helpers.ts';

const TABLE: Timeline = {
  version: 1,
  fps: 30,
  acts: [{actId: 4, start: 4572, durationInFrames: 2314}],
  shots: [
    {shotId: 'S09', start: 3474, durationInFrames: 828, actId: 3},
    {shotId: 'S11', start: 4572, durationInFrames: 1240, actId: 4},
  ],
};
const TIMELINES = {'HowWeSee-16x9': TABLE};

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
  const md = renderFeedbackMd([note], {timelines: TIMELINES});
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

test('MD-04 两条意见分属 S09/S11：按镜头表顺序分组，组内按帧号升序', () => {
  const early = makeNote({
    id: 'n-s11-early',
    frameAnchor: makeAnchor({absoluteFrame: 4600, shotId: 'S11', shotRelativeFrame: 28}),
  });
  const late = makeNote({
    id: 'n-s11-late',
    frameAnchor: makeAnchor({absoluteFrame: 5000, shotId: 'S11', shotRelativeFrame: 428}),
  });
  const s09 = makeNote({
    id: 'n-s09',
    frameAnchor: makeAnchor({absoluteFrame: 3500, shotId: 'S09', shotRelativeFrame: 26, actId: 3}),
  });
  const md = renderFeedbackMd([late, s09, early], {timelines: TIMELINES});
  const idxS09 = md.search(/^## .*\bS09\b/m);
  const idxS11 = md.search(/^## .*\bS11\b/m);
  assert.ok(idxS09 >= 0 && idxS11 > idxS09, 'S09 组应在 S11 组之前（按镜头表顺序）');
  const idxEarly = md.indexOf('- 帧：4600');
  const idxLate = md.indexOf('- 帧：5000');
  assert.ok(idxEarly >= 0 && idxLate > idxEarly, '组内按帧号升序');
  assert.ok(idxEarly > idxS11, '4600 应落在 S11 组内');});

test('MD-05 文本含 | 与换行：不破坏结构，| 转义、换行转 <br>', () => {
  const note = makeNote({text: '第一行|带竖线\n第二行'});
  const md = renderFeedbackMd([note]);
  assert.match(md, /第一行\\\|带竖线<br>第二行/);
  // 标题行是首行，不应含换行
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
    makeNote({id: 'b', frameAnchor: makeAnchor({absoluteFrame: 5000})}),
    makeNote({id: 'a', frameAnchor: makeAnchor({absoluteFrame: 4600})}),
  ];
  const opts = {timelines: TIMELINES, srcHash: 'deadbeef'};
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

test('MD 补充：合成级锚点追加「锚定：合成级」行', () => {
  const note = makeNote({
    frameAnchor: makeAnchor({
      shotId: 'HowWeSee-16x9',
      shotRelativeFrame: 5084,
      actId: null,
      actRelativeFrame: null,
    }),
  });
  const md = renderFeedbackMd([note]);
  assert.match(md, /- 锚定：合成级（该帧不属于任何镜头）/);
});

test('MD 补充：fps 优先取 timelines[compositionId].fps，其次 defaultFps，再兜底 30', () => {
  const note = makeNote({frameAnchor: makeAnchor({absoluteFrame: 60})});
  const withTable = renderFeedbackMd([note], {timelines: {'HowWeSee-16x9': {...TABLE, fps: 60}}});
  assert.match(withTable, /（00:01\.00）/);
  const withDefault = renderFeedbackMd([note], {defaultFps: 60});
  assert.match(withDefault, /（00:01\.00）/);
  const fallback = renderFeedbackMd([note]);
  assert.match(fallback, /（00:02\.00）/);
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
// 且输出中可区分合成。当前实现只按 shotId 分组 → 本用例应失败，待实现修复后复测。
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
  const md = renderFeedbackMd([a, b], {timelines: TIMELINES});

  // 拆成「标题 → 正文」块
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

  // 每组内容不得交错：每组只含自己的意见
  assert.match(mainBlock!.body, /主片意见/);
  assert.doesNotMatch(mainBlock!.body, /分幕意见/, '主片组混入了分幕意见');
  assert.match(sceneBlock!.body, /分幕意见/);
  assert.doesNotMatch(sceneBlock!.body, /主片意见/, '分幕组混入了主片意见');
});
