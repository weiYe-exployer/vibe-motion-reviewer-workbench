/** R10-NAV 派生纯函数单测（N-U01…N-U10）。
 *
 * 目标模块 `src/shared/timeline-nav.ts` 在 v0.3.0 步骤 2 基线尚不存在，
 * 本文件在未实现时按预期红（`Cannot find module`）。
 * 契约来源：[实现设计 §4.1 / §4.6](../../doc/ui-nav-and-aspect-design.md)。
 *
 * 边界口径以 §4.6 为准：`prev*Target` 在「不在任何区间」时回到
 * 「start 小于当前帧的最后一个区间起点」。因此镜头表 S1..X1、frame=270（X1 之后）
 * 的上一镜是 X1 的起点 250，而不是 S4 的 210。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actLabel,
  shotLabel,
  shotAtFrame,
  actAtFrame,
  actOfShot,
  prevActTarget,
  nextActTarget,
  prevShotTarget,
  nextShotTarget,
  groupShotsByAct,
} from '../../src/shared/timeline-nav.ts';
import type {Timeline, Act, Shot} from '../../src/shared/frame-anchor.ts';

const TABLE: Timeline = {
  version: 1,
  fps: 30,
  acts: [
    {actId: 1, start: 0, durationInFrames: 90},
    {actId: 2, start: 90, durationInFrames: 210},
  ],
  shots: [
    {shotId: 'S1', start: 0, durationInFrames: 60, actId: 1},
    {shotId: 'S2', start: 60, durationInFrames: 30, actId: 1},
    {shotId: 'S3', start: 90, durationInFrames: 120, actId: 2},
    {shotId: 'S4', start: 210, durationInFrames: 40, actId: 2},
    {shotId: 'X1', start: 250, durationInFrames: 20, actId: null},
  ],
};

// ---------------------------------------------------------------- N-U01/N-U02 显示名回退

test('N-U01 actLabel：有 label 用 label（trim），否则回退「第 N 幕」', () => {
  const withLabel: Act = {actId: 1, start: 0, durationInFrames: 90, label: '开场'};
  const noLabel: Act = {actId: 2, start: 90, durationInFrames: 210};
  assert.equal(actLabel(withLabel), '开场');
  assert.equal(actLabel(noLabel), '第 2 幕');
  // 空白 label 不在合法数据里（校验会拒绝），但显示函数仍须回退
  assert.equal(actLabel({...withLabel, label: '   '}), '第 1 幕');
});

test('N-U02 shotLabel：有 label 用 label（trim），否则回退 shotId', () => {
  const shot: Shot = {shotId: 'S1', start: 0, durationInFrames: 60, actId: 1, label: '信标'};
  assert.equal(shotLabel(shot), '信标');
  assert.equal(shotLabel({shotId: 'S2', start: 60, durationInFrames: 30, actId: 1}), 'S2');
  assert.equal(shotLabel({...shot, label: '  '}), 'S1');
});

// ---------------------------------------------------------------- N-U03/N-U04 半开区间

test('N-U03 shotAtFrame：半开区间 [start, start+duration)，边界不差一帧', () => {
  const at = (f: number) => shotAtFrame(TABLE, f)?.shotId ?? null;
  assert.equal(at(0), 'S1');
  assert.equal(at(59), 'S1');
  assert.equal(at(60), 'S2');
  assert.equal(at(89), 'S2');
  assert.equal(at(90), 'S3');
  assert.equal(at(209), 'S3');
  assert.equal(at(210), 'S4');
  assert.equal(at(249), 'S4');
  assert.equal(at(250), 'X1');
  assert.equal(at(269), 'X1');
  assert.equal(at(270), null);
  assert.equal(at(299), null);
});

test('N-U04 actAtFrame：半开区间与幕边界', () => {
  const at = (f: number) => actAtFrame(TABLE, f)?.actId ?? null;
  assert.equal(at(0), 1);
  assert.equal(at(89), 1);
  assert.equal(at(90), 2);
  assert.equal(at(299), 2);
  assert.equal(at(300), null);
});

test('N-U04b actOfShot：按 shot.actId 查幕；未分幕/空镜头返回 null', () => {
  assert.equal(actOfShot(TABLE, TABLE.shots[0])?.actId, 1);
  assert.equal(actOfShot(TABLE, TABLE.shots[4]), null); // X1 actId=null
  assert.equal(actOfShot(TABLE, null), null);
});

// ---------------------------------------------------------------- N-U05 分组

test('N-U05 groupShotsByAct：按幕分组、空幕仍输出、未分幕置底', () => {
  const groups = groupShotsByAct(TABLE);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].act?.actId, 1);
  assert.deepEqual(groups[0].shots.map((s) => s.shotId), ['S1', 'S2']);
  assert.equal(groups[1].act?.actId, 2);
  assert.deepEqual(groups[1].shots.map((s) => s.shotId), ['S3', 'S4']);
  assert.equal(groups[2].act, null);
  assert.deepEqual(groups[2].shots.map((s) => s.shotId), ['X1']);

  // 空幕仍输出；没有未分幕镜头时不出现 null 组
  const withEmptyAct: Timeline = {
    version: 1,
    fps: 30,
    acts: [
      {actId: 1, start: 0, durationInFrames: 30},
      {actId: 2, start: 30, durationInFrames: 30},
    ],
    shots: [{shotId: 'A1', start: 0, durationInFrames: 30, actId: 1}],
  };
  const groups2 = groupShotsByAct(withEmptyAct);
  assert.equal(groups2.length, 2, '空幕必须仍输出');
  assert.equal(groups2[1].act?.actId, 2);
  assert.deepEqual(groups2[1].shots, []);
  assert.ok(groups2.every((g) => g.act !== null), '无未分幕镜头时不得出现 null 组');
});

// ---------------------------------------------------------------- N-U06/N-U07 跳幕边界

test('N-U06 prevActTarget：首帧禁用、幕内回本幕首、幕首回上一幕、末帧回本幕首', () => {
  assert.equal(prevActTarget(TABLE, 0), null);
  assert.equal(prevActTarget(TABLE, 45), 0);
  assert.equal(prevActTarget(TABLE, 90), 0);
  assert.equal(prevActTarget(TABLE, 389), 90);
});

test('N-U07 nextActTarget：首帧到下一幕、幕首到下一幕、末幕与末帧禁用', () => {
  assert.equal(nextActTarget(TABLE, 0), 90);
  assert.equal(nextActTarget(TABLE, 45), 90);
  assert.equal(nextActTarget(TABLE, 90), null);
  assert.equal(nextActTarget(TABLE, 389), null);
});

// ---------------------------------------------------------------- N-U08 幕间空隙

test('N-U08 幕间空隙：上一幕回到空隙前最后一幕，下一幕到空隙后第一幕', () => {
  const gapTable: Timeline = {
    version: 1,
    fps: 30,
    acts: [
      {actId: 1, start: 0, durationInFrames: 90},
      {actId: 2, start: 100, durationInFrames: 100},
    ],
    shots: [],
  };
  assert.equal(prevActTarget(gapTable, 95), 0);
  assert.equal(nextActTarget(gapTable, 95), 100);
});

// ---------------------------------------------------------------- N-U09 跳镜边界

test('N-U09 prevShotTarget/nextShotTarget：镜头外空隙按 §4.6 同构规则', () => {
  // X1 = [250,270)；frame=270 在其之后 → 上一镜是 X1 起点 250
  assert.equal(prevShotTarget(TABLE, 270), 250);
  assert.equal(nextShotTarget(TABLE, 270), null);
  // X1 起点：上一镜是 S4 起点
  assert.equal(prevShotTarget(TABLE, 250), 210);
  // 首帧：上一镜禁用，下一镜到 S2 起点
  assert.equal(prevShotTarget(TABLE, 0), null);
  assert.equal(nextShotTarget(TABLE, 0), 60);
  // 幕内镜头中段回本镜起点
  assert.equal(prevShotTarget(TABLE, 120), 90);
  assert.equal(nextShotTarget(TABLE, 120), 210);
});

// ---------------------------------------------------------------- N-U10 无表

test('N-U10 无表时四个跳转函数全部返回 null', () => {
  for (const f of [0, 45, 90, 389]) {
    assert.equal(prevActTarget(null, f), null);
    assert.equal(nextActTarget(null, f), null);
    assert.equal(prevShotTarget(null, f), null);
    assert.equal(nextShotTarget(null, f), null);
  }
  assert.equal(shotAtFrame(null, 0), null);
  assert.equal(actAtFrame(null, 0), null);
});
