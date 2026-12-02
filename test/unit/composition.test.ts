/** R9-ASPECT 共享纯函数单测（A-U01…A-U10）。
 *
 * 目标模块 `src/shared/composition.ts` 在 v0.3.0 步骤 2 基线尚不存在，
 * 本文件在未实现时按预期红：`Cannot find module` / `isValidCompositionSize is not a function`。
 * 契约来源：[实现设计 §3.1 / §3.3 / §3.5](../../doc/ui-nav-and-aspect-design.md)，
 * 裁决见 §10.1（U7 徽章、U8 文案）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidCompositionSize,
  sizeVerdict,
  compositionOptionState,
  pickDefaultComposition,
  aspectBadge,
  formatCompositionSummary,
} from '../../src/shared/composition.ts';

type Comp = {id: string; width: number; height: number};

const c = (id: string, width: number, height: number): Comp => ({id, width, height});

// ---------------------------------------------------------------- A-U01 合法尺寸

test('A-U01 合法尺寸：任意正有限整数宽高均通过（不再限定 16:9）', () => {
  assert.equal(isValidCompositionSize(1920, 1080), true);
  assert.equal(isValidCompositionSize(720, 960), true);
  assert.equal(isValidCompositionSize(1000, 1000), true);
  assert.equal(isValidCompositionSize(2560, 1080), true);
  assert.equal(isValidCompositionSize(1080, 1920), true);
  assert.equal(isValidCompositionSize(1440, 1080), true);
});

// ---------------------------------------------------------------- A-U02 非法尺寸

test('A-U02 非法尺寸：0/负/NaN/Infinity/缺失/字符串/非整数 全部拒绝且原因可区分', () => {
  const cases: Array<[unknown, unknown, string]> = [
    [0, 1080, 'non-positive'],
    [1080, 0, 'non-positive'],
    [-1, 1080, 'non-positive'],
    [NaN, 1080, 'not-finite'],
    [Infinity, 1080, 'not-finite'],
    [undefined, 1080, 'missing'],
    ['1920', 1080, 'missing'],
    [1920.5, 1080, 'not-integer'],
  ];
  for (const [w, h, reason] of cases) {
    assert.equal(isValidCompositionSize(w, h), false, `${String(w)}×${String(h)} 不应通过`);
    const verdict = sizeVerdict(w, h);
    assert.equal(verdict.ok, false, `${String(w)}×${String(h)} 判定应为非法`);
    assert.equal((verdict as {reason: string}).reason, reason, `${String(w)}×${String(h)} 原因`);
  }
});

test('A-U02b sizeVerdict 合法时返回 ok:true 且无 reason', () => {
  const verdict = sizeVerdict(1920, 1080);
  assert.deepEqual(verdict, {ok: true});
});

// ---------------------------------------------------------------- A-U03 选项状态

test('A-U03 选项状态：非法项 disabled + 中文原因后缀；合法项可选项无后缀', () => {
  assert.deepEqual(compositionOptionState({width: 0, height: 0}), {
    disabled: true,
    reason: 'non-positive',
    suffix: '（尺寸非法：必须为正）',
  });
  assert.deepEqual(compositionOptionState({width: 1920.5, height: 1080}), {
    disabled: true,
    reason: 'not-integer',
    suffix: '（尺寸非法：非整数）',
  });
  assert.deepEqual(compositionOptionState({width: NaN, height: 1080}), {
    disabled: true,
    reason: 'not-finite',
    suffix: '（尺寸非法：非有限数）',
  });
  assert.deepEqual(compositionOptionState({width: undefined, height: 1080}), {
    disabled: true,
    reason: 'missing',
    suffix: '（尺寸非法：缺失）',
  });
  assert.deepEqual(compositionOptionState({width: 1920, height: 1080}), {
    disabled: false,
    reason: null,
    suffix: '',
  });
});

// ---------------------------------------------------------------- A-U04 默认挑选

test('A-U04 pickDefaultComposition：非 Scene- 优先，-16x9 仅同优先级次序提示', () => {
  assert.equal(pickDefaultComposition([c('Scene-A', 1920, 1080), c('Main', 1920, 1080)])?.id, 'Main');
  assert.equal(
    pickDefaultComposition([c('Scene-A-16x9', 1920, 1080), c('Scene-B', 1920, 1080)])?.id,
    'Scene-A-16x9',
  );
  assert.equal(
    pickDefaultComposition([c('Hero-9x16', 1080, 1920), c('Hero-16x9', 1920, 1080)])?.id,
    'Hero-16x9',
  );
  assert.equal(
    pickDefaultComposition([c('Hero-9x16', 1080, 1920), c('Hero-1x1', 1000, 1000)])?.id,
    'Hero-9x16',
  );
  // 非法尺寸先剔除，即使它带 -16x9 后缀
  assert.equal(
    pickDefaultComposition([c('Broken-16x9', 0, 1080), c('Main', 1920, 1080)])?.id,
    'Main',
  );
});

// ---------------------------------------------------------------- A-U05 空/全非法

test('A-U05 pickDefaultComposition：全非法与空数组均返回 null', () => {
  assert.equal(pickDefaultComposition([c('A', 0, 0), c('B', -1, 1080)]), null);
  assert.equal(pickDefaultComposition([]), null);
});

// ---------------------------------------------------------------- A-U06/A-U07 画幅徽章

test('A-U06 aspectBadge：约分 → 已知比例 → x.xx:1，非法尺寸为 —', () => {
  assert.equal(aspectBadge(1920, 1080), '16:9');
  assert.equal(aspectBadge(1080, 1920), '9:16');
  assert.equal(aspectBadge(720, 960), '3:4');
  assert.equal(aspectBadge(1440, 1080), '4:3');
  assert.equal(aspectBadge(1000, 1000), '1:1');
  // 64:27 两项超出约分上限（40），比值 2.370 与 21:9 相差 1.56% < 2%
  assert.equal(aspectBadge(2560, 1080), '21:9');
  // 约分后仍超 40 且与所有已知比例相差 > 2%
  assert.equal(aspectBadge(1601, 1000), '1.60:1');
  assert.equal(aspectBadge(0, 1080), '—');
});

test('A-U07 aspectBadge：非整数尺寸不崩溃，落在已知比例容差内时归一', () => {
  assert.equal(aspectBadge(1921, 1081), '16:9');
});

// ---------------------------------------------------------------- A-U08 底部摘要

test('A-U08 formatCompositionSummary：宽高 · 比例 · fps · 时长（帧数）', () => {
  assert.equal(
    formatCompositionSummary({width: 1920, height: 1080, fps: 30, durationInFrames: 390}),
    '1920×1080 · 16:9 · 30fps · 13.0s（390f）',
  );
  // fps <= 0 时省略时长段
  const noFps = formatCompositionSummary({width: 1920, height: 1080, fps: 0, durationInFrames: 390});
  assert.doesNotMatch(noFps, /s（/);
  assert.match(noFps, /1920×1080/);
});
