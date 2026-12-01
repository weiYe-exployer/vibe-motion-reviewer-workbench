/** FRAME-01..06 + 契约 §3 写入/读取语义（R5 / Q12 / 补充 2 §1–§4）。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  anchorFromFrame,
  adoptAnchor,
  deriveAnchor,
  findAct,
  findShotAtFrame,
  findShotById,
  isFrameInGap,
} from '../../src/shared/frame-anchor.ts';
import type {Timeline} from '../../src/shared/frame-anchor.ts';
import {makeAnchor} from './helpers.ts';

/** 与夹具 `HowWeSee-16x9` 一致的真实镜头表（节选到 S11 所在幕）。 */
const TABLE: Timeline = {
  version: 1,
  fps: 30,
  acts: [
    {actId: 0, start: 0, durationInFrames: 492},
    {actId: 1, start: 492, durationInFrames: 684},
    {actId: 2, start: 1176, durationInFrames: 1776},
    {actId: 3, start: 2952, durationInFrames: 1620},
    {actId: 4, start: 4572, durationInFrames: 2314},
    {actId: 5, start: 6886, durationInFrames: 510},
  ],
  shots: [
    {shotId: 'S00a', start: 0, durationInFrames: 306, actId: 0},
    {shotId: 'S00b', start: 306, durationInFrames: 66, actId: 0},
    {shotId: 'S00c', start: 372, durationInFrames: 120, actId: 0},
    {shotId: 'S01', start: 492, durationInFrames: 486, actId: 1},
    {shotId: 'S02', start: 978, durationInFrames: 198, actId: 1},
    {shotId: 'S03-0', start: 1176, durationInFrames: 648, actId: 2},
    {shotId: 'S08', start: 2952, durationInFrames: 522, actId: 3},
    {shotId: 'S09', start: 3474, durationInFrames: 828, actId: 3},
    {shotId: 'S10', start: 4302, durationInFrames: 270, actId: 3},
    {shotId: 'S11', start: 4572, durationInFrames: 1240, actId: 4},
    {shotId: 'S12', start: 5812, durationInFrames: 324, actId: 4},
  ],
};

const COMP = 'HowWeSee-16x9';

// ---------------------------------------------------------------- 查找原语

test('FRAME 原语：半开区间 [start,end) 命中', () => {
  assert.equal(findShotAtFrame(TABLE.shots, 4572)?.shotId, 'S11');
  assert.equal(findShotAtFrame(TABLE.shots, 5811)?.shotId, 'S11');
  assert.equal(findShotAtFrame(TABLE.shots, 5812)?.shotId, 'S12');
  assert.equal(findShotAtFrame(TABLE.shots, 5084)?.shotId, 'S11');
});

test('FRAME-05 半开区间边界：absoluteFrame === end 不属于该镜头', () => {
  const shot = findShotById(TABLE.shots, 'S11')!;
  const end = shot.start + shot.durationInFrames;
  assert.equal(findShotAtFrame(TABLE.shots, end)?.shotId, 'S12');
  assert.equal(isFrameInGap([shot], end), true);
});

test('FRAME 原语：findShotById / findAct 未命中返回 null', () => {
  assert.equal(findShotById(TABLE.shots, 'NOPE'), null);
  assert.equal(findAct(TABLE.acts, null), null);
  assert.equal(findAct(TABLE.acts, 99), null);
});

// ---------------------------------------------------------------- 写入语义

test('FRAME-01 写入：绝对帧 5084 落在 S11 → 五值精确', () => {
  const r = anchorFromFrame(5084, COMP, TABLE);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.kind, 'shot');
  assert.deepEqual(r.anchor, {
    absoluteFrame: 5084,
    shotId: 'S11',
    shotRelativeFrame: 512,
    actId: 4,
    actRelativeFrame: 512,
  });
});

test('写入：无表 → 合成级锚点（shotId = compositionId 哨兵，幕为 null）', () => {
  const r = anchorFromFrame(5084, COMP, null);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.kind, 'composition');
  assert.deepEqual(r.anchor, {
    absoluteFrame: 5084,
    shotId: COMP,
    shotRelativeFrame: 5084,
    actId: null,
    actRelativeFrame: null,
  });
});

test('写入：表存在但帧落在镜头空隙 → 合成级锚点', () => {
  // 构造一个有空隙的表：S01 [0,100)，S02 [200,300)
  const gapTable: Timeline = {
    version: 1,
    fps: 30,
    acts: [],
    shots: [
      {shotId: 'S01', start: 0, durationInFrames: 100, actId: null},
      {shotId: 'S02', start: 200, durationInFrames: 100, actId: null},
    ],
  };
  const r = anchorFromFrame(150, COMP, gapTable);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.kind, 'composition');
  assert.equal(r.anchor.shotId, COMP);
  assert.equal(r.anchor.absoluteFrame, 150);
});

test('写入：给定合成总帧数时越界 → ok:false（调用方 400）', () => {
  const r = anchorFromFrame(7396, COMP, TABLE, 7396);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.reason, 'frame-out-of-composition');
});

test('写入：负数或非整数帧 → ok:false', () => {
  assert.equal(anchorFromFrame(-1, COMP, TABLE).ok, false);
  assert.equal(anchorFromFrame(1.5, COMP, TABLE).ok, false);
});

test('写入：actId 存在但 acts 里找不到 → actRelativeFrame 为 null，不抛错', () => {
  const noActs: Timeline = {...TABLE, acts: []};
  const r = anchorFromFrame(5084, COMP, noActs);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.anchor.actId, 4);
  assert.equal(r.anchor.actRelativeFrame, null);
});

// ---------------------------------------------------------------- 读取语义

test('FRAME-01 读取：时间轴不变 → exact，needsReview=false', () => {
  const d = deriveAnchor({stored: makeAnchor(), compositionId: COMP, table: TABLE});
  assert.equal(d.outcome, 'exact');
  assert.equal(d.severity, 'none');
  assert.equal(d.needsReview, false);
  assert.equal(d.derived.shotRelativeFrame, 512);
  assert.equal(d.derived.actId, 4);
});

test('FRAME-02 读取：S11 起点后移 100 帧，绝对帧仍在区间 → exact 且相对帧按新起点重算', () => {
  const shifted: Timeline = {
    ...TABLE,
    shots: TABLE.shots.map((s) =>
      s.shotId === 'S11' ? {...s, start: s.start + 100} : s,
    ),
  };
  const d = deriveAnchor({stored: makeAnchor(), compositionId: COMP, table: shifted});
  assert.equal(d.outcome, 'exact');
  assert.equal(d.derived.shotRelativeFrame, 5084 - 4672);
  assert.equal(d.needsReview, false);
});

test('FRAME-02b 读取：起点前移使绝对帧滑出镜头 → frame-outside-shot，需复核，原值保留', () => {
  // S11 起点后移到 5100：5084 < 5100 → 越出
  const shifted: Timeline = {
    ...TABLE,
    shots: TABLE.shots.map((s) =>
      s.shotId === 'S11' ? {...s, start: 5100, durationInFrames: 500} : s,
    ),
  };
  const stored = makeAnchor();
  const d = deriveAnchor({stored, compositionId: COMP, table: shifted});
  assert.equal(d.outcome, 'frame-outside-shot');
  assert.equal(d.severity, 'error');
  assert.equal(d.needsReview, true);
  assert.deepEqual(d.derived, stored, '除 exact 外 derived 必须等于原值');
});

test('FRAME-03 读取：新表删除了 S11 → shot-missing，需复核，shotId 与绝对帧保留', () => {
  const removed: Timeline = {
    ...TABLE,
    shots: TABLE.shots.filter((s) => s.shotId !== 'S11'),
  };
  const stored = makeAnchor();
  const d = deriveAnchor({stored, compositionId: COMP, table: removed});
  assert.equal(d.outcome, 'shot-missing');
  assert.equal(d.needsReview, true);
  assert.equal(d.derived.shotId, 'S11');
  assert.equal(d.derived.absoluteFrame, 5084);
});

test('FRAME-04 读取：S11 时长缩短使 5084 越出 → frame-outside-shot', () => {
  const shortened: Timeline = {
    ...TABLE,
    shots: TABLE.shots.map((s) =>
      s.shotId === 'S11' ? {...s, durationInFrames: 400} : s,
    ),
  };
  const d = deriveAnchor({stored: makeAnchor(), compositionId: COMP, table: shortened});
  assert.equal(d.outcome, 'frame-outside-shot');
  assert.equal(d.needsReview, true);
});

test('FRAME-06 读取：幕起点变动 → actRelativeFrame 按新幕起点重算', () => {
  const newActs = TABLE.acts.map((a) =>
    a.actId === 4 ? {...a, start: a.start - 100} : a,
  );
  const d = deriveAnchor({
    stored: makeAnchor(),
    compositionId: COMP,
    table: {...TABLE, acts: newActs},
  });
  assert.equal(d.outcome, 'exact');
  assert.equal(d.derived.actId, 4);
  assert.equal(d.derived.actRelativeFrame, 5084 - 4472);
});

test('读取：真实镜头锚但整张表缺失 → table-absent-for-real-anchor（error，需复核）', () => {
  const d = deriveAnchor({stored: makeAnchor(), compositionId: COMP, table: null});
  assert.equal(d.outcome, 'table-absent-for-real-anchor');
  assert.equal(d.severity, 'error');
  assert.equal(d.needsReview, true);
});

test('读取：表绑定校验失败 → table-invalid 优先于其它判定', () => {
  const d = deriveAnchor({
    stored: makeAnchor(),
    compositionId: COMP,
    table: TABLE,
    tableInvalid: true,
  });
  assert.equal(d.outcome, 'table-invalid');
  assert.equal(d.needsReview, true);
});

// ---------------------------------------------------------------- 合成级锚点（有表 / 无表 / 空隙）

test('合成级锚点 + 无表 → composition-level（info，不算需复核）', () => {
  const stored = makeAnchor({shotId: COMP, shotRelativeFrame: 5084, actId: null, actRelativeFrame: null});
  const d = deriveAnchor({stored, compositionId: COMP, table: null});
  assert.equal(d.outcome, 'composition-level');
  assert.equal(d.severity, 'info');
  assert.equal(d.needsReview, false);
});

test('合成级锚点 + 有表但帧在空隙 → frame-in-gap（info）', () => {
  const gapTable: Timeline = {
    version: 1,
    fps: 30,
    acts: [],
    shots: [{shotId: 'S01', start: 0, durationInFrames: 100, actId: null}],
  };
  const stored = makeAnchor({shotId: COMP, absoluteFrame: 500, shotRelativeFrame: 500, actId: null, actRelativeFrame: null});
  const d = deriveAnchor({stored, compositionId: COMP, table: gapTable});
  assert.equal(d.outcome, 'frame-in-gap');
  assert.equal(d.needsReview, false);
});

test('合成级锚点 + 表已覆盖该帧 → adoptable（info），原值不动', () => {
  const stored = makeAnchor({shotId: COMP, shotRelativeFrame: 5084, actId: null, actRelativeFrame: null});
  const d = deriveAnchor({stored, compositionId: COMP, table: TABLE});
  assert.equal(d.outcome, 'adoptable');
  assert.equal(d.severity, 'info');
  assert.deepEqual(d.derived, stored);
});

// ---------------------------------------------------------------- adoptAnchor

test('adoptAnchor：仅 adoptable 可采纳，改写为真实镜头锚', () => {
  const stored = makeAnchor({shotId: COMP, shotRelativeFrame: 5084, actId: null, actRelativeFrame: null});
  const d = deriveAnchor({stored, compositionId: COMP, table: TABLE});
  const adopted = adoptAnchor(d, COMP, TABLE);
  assert.deepEqual(adopted, {
    absoluteFrame: 5084,
    shotId: 'S11',
    shotRelativeFrame: 512,
    actId: 4,
    actRelativeFrame: 512,
  });
});

test('adoptAnchor：非 adoptable 一律返回 null（含 exact / shot-missing）', () => {
  const exact = deriveAnchor({stored: makeAnchor(), compositionId: COMP, table: TABLE});
  assert.equal(adoptAnchor(exact, COMP, TABLE), null);

  const missing = deriveAnchor({
    stored: makeAnchor(),
    compositionId: COMP,
    table: {...TABLE, shots: TABLE.shots.filter((s) => s.shotId !== 'S11')},
  });
  assert.equal(adoptAnchor(missing, COMP, TABLE), null);
});

test('adoptAnchor：adoptable 但新表该帧落进空隙 → null（不制造错误锚点）', () => {
  const gapTable: Timeline = {
    version: 1,
    fps: 30,
    acts: [],
    shots: [{shotId: 'S01', start: 0, durationInFrames: 100, actId: null}],
  };
  const stored = makeAnchor({shotId: COMP, absoluteFrame: 500, shotRelativeFrame: 500, actId: null, actRelativeFrame: null});
  const d = deriveAnchor({stored, compositionId: COMP, table: gapTable});
  assert.equal(d.outcome, 'frame-in-gap');
  assert.equal(adoptAnchor(d, COMP, gapTable), null);
});
