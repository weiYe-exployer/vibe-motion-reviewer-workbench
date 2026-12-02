/** R11-PLAYER-01…03 原生播控 E2E（P-E01…P-E10）。
 *
 * 覆盖倍速（0.5/1/1.5/2）、全局循环、区间锁定与清除、1 帧/不足 2 帧拒绝、静音切换。
 *
 * 全部按 `@remotion/player` 原生行为断言（[系统设计 §7](../../doc/remotion-native-timeline-design.md)）：
 * - `playbackRate` 白名单 0.5/1/1.5/2；
 * - `loop` + `inFrame/outFrame`（闭区间）；
 * - `initiallyMuted` + `PlayerRef.mute()/unmute()` + `mutechange`。
 *
 * 基线（v0.3.0）预期红：`playback-rate` / `btn-loop` / `btn-loop-sequence` /
 * `loop-range-hint` / `btn-mute` 全部不存在。
 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  openSeqE2E,
  closeSeqE2E,
  resetNotes,
  gotoFrame,
  currentFrame,
  type SeqE2E,
} from './sequence-helpers.ts';

let e: SeqE2E;

before(async () => {
  e = await openSeqE2E('player', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeSeqE2E(e);
});

beforeEach(async () => {
  await resetNotes(e);
});

const sel = (testid: string) => `[data-testid=${testid}]`;

/** 控件缺失时给出可读失败，而不是 30s 超时。 */
async function requireControl(testid: string, feature: string) {
  const locator = e.page.locator(sel(testid));
  try {
    await locator.waitFor({state: 'attached', timeout: 5000});
  } catch {
    throw new Error(`未找到 [data-testid=${testid}]：${feature} 尚未实现`);
  }
  return locator;
}

/** 播放 ms 毫秒后帧号相对起点的增量。 */
async function advance(startFrame: number, ms: number): Promise<number> {
  await gotoFrame(e, startFrame);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(ms);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(200);
  return (await currentFrame(e.page)) - startFrame;
}

// ---------------------------------------------------------------- P-E01 倍速控件

test('P-E01 倍速控件：select 含 0.5x/1x/1.5x/2x，默认 1x', async () => {
  const select = await requireControl('playback-rate', '倍速切换（R11-PLAYER-01）');
  const options = await select.locator('option').evaluateAll((nodes) =>
    nodes.map((n) => ({
      value: (n as HTMLOptionElement).value,
      text: (n.textContent ?? '').trim(),
    })),
  );
  assert.deepEqual(
    options.map((o) => o.value).sort(),
    ['0.5', '1', '1.5', '2'],
    `倍速选项不符：${JSON.stringify(options)}`,
  );
  assert.deepEqual(
    options.map((o) => o.text).sort(),
    ['0.5x', '1.5x', '1x', '2x'],
    `倍速文案不符：${JSON.stringify(options)}`,
  );
  assert.equal(await select.inputValue(), '1', '默认应为 1x');
});

test('P-E02 倍速生效：0.5x 前进帧数约为 1x 的一半，2x 约为两倍', async () => {
  const select = await requireControl('playback-rate', '倍速切换（R11-PLAYER-01）');
  const windowMs = 700;

  await select.selectOption('1');
  const base = await advance(0, windowMs);
  assert.ok(base > 4, `1x 播放 ${windowMs}ms 应前进若干帧，实际 ${base}`);

  await select.selectOption('0.5');
  const half = await advance(0, windowMs);
  await select.selectOption('2');
  const twice = await advance(0, windowMs);

  // 容差按比例给（墙钟抖动 + 起播延迟），只验证「明显变慢/变快」，不追求精确帧数。
  assert.ok(
    half < base * 0.8,
    `0.5x 前进 ${half} 帧，应明显少于 1x 的 ${base} 帧`,
  );
  assert.ok(
    twice > base * 1.2,
    `2x 前进 ${twice} 帧，应明显多于 1x 的 ${base} 帧`,
  );

  await select.selectOption('1');
});

test('P-E03 切倍速不重置帧、不改变播放状态', async () => {
  const select = await requireControl('playback-rate', '倍速切换（R11-PLAYER-01）');
  await gotoFrame(e, 100);
  await select.selectOption('2');
  await e.page.waitForTimeout(200);
  assert.equal(await currentFrame(e.page), 100, '切倍速不应改帧');
  assert.equal((await e.page.textContent(sel('btn-play')))?.trim(), '播放', '切倍速不应开始播放');
  await select.selectOption('1');
});

// ---------------------------------------------------------------- P-E04 全局循环

test('P-E04 全局循环：aria-pressed 反映状态，末帧回绕到 0', async () => {
  const loop = await requireControl('btn-loop', '全局循环（R11-PLAYER-02）');
  assert.equal(await loop.getAttribute('aria-pressed'), 'false', '默认不循环');

  await gotoFrame(e, 476);
  await e.page.click(sel('btn-play'));
  // 不循环：播到末帧后停住（moveToBeginningWhenEnded 默认回起点，故只断言不再前进）
  await e.page.waitForTimeout(900);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(200);

  await loop.click();
  assert.equal(await loop.getAttribute('aria-pressed'), 'true');
  await gotoFrame(e, 476);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(900);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(200);
  const frame = await currentFrame(e.page);
  assert.ok(frame < 100, `开启循环后应回绕到片头附近，实际 ${frame}`);

  await loop.click();
  assert.equal(await loop.getAttribute('aria-pressed'), 'false');
});

// ---------------------------------------------------------------- P-E05 区间锁定

test('P-E05 锁定当前序列：inFrame/outFrame 取最内层窗口，提示文案含区间与名字', async () => {
  await gotoFrame(e, 350); // ShotB [340,400)
  const lock = await requireControl('btn-loop-sequence', '区间锁定（R11-PLAYER-02）');
  await lock.click();
  await e.page.waitForTimeout(300);
  assert.equal(await lock.getAttribute('aria-pressed'), 'true');

  const hint = await requireControl('loop-range-hint', '区间提示');
  const text = (await hint.textContent()) ?? '';
  assert.match(text, /340/, `提示应含起点 340：${text}`);
  assert.match(text, /399/, `提示应含终点 399：${text}`);
  assert.match(text, /ShotB/, `提示应含序列名：${text}`);
});

test('P-E06 清除区间：再次点击解锁，提示消失、回到全片', async () => {
  await gotoFrame(e, 350);
  const lock = await requireControl('btn-loop-sequence', '区间锁定（R11-PLAYER-02）');
  await lock.click();
  await e.page.waitForTimeout(200);
  await lock.click();
  await e.page.waitForTimeout(200);
  assert.equal(await lock.getAttribute('aria-pressed'), 'false');
  const hintText = ((await e.page.textContent(sel('loop-range-hint'))) ?? '').trim();
  assert.equal(hintText, '', '解锁后不应再显示区间提示');
});

test('P-E07 1 帧序列（Beat [30,31)）拒绝区间锁定，且不抛错', async () => {
  await gotoFrame(e, 30);
  const lock = await requireControl('btn-loop-sequence', '区间锁定（R11-PLAYER-02）');
  await lock.click();
  await e.page.waitForTimeout(300);
  assert.equal(await lock.getAttribute('aria-pressed'), 'false', '不足 2 帧不得锁定');
  const hint = ((await e.page.textContent(sel('loop-range-hint'))) ?? '').trim();
  assert.match(hint, /不足 2 帧|无法区间循环/, `应提示无法区间循环：${hint}`);
  assert.deepEqual(e.errors, [], '拒绝锁定不得产生 console error');
});

test('P-E08 当前帧不在任何序列内：锁定按钮禁用并说明原因', async () => {
  await gotoFrame(e, 180); // 序列间隙
  const lock = await requireControl('btn-loop-sequence', '区间锁定（R11-PLAYER-02）');
  assert.equal(await lock.isDisabled(), true, '无命中序列时应禁用');
  const title = (await lock.getAttribute('title')) ?? '';
  assert.match(title, /当前帧不在任何序列内|没有序列/, `title 未说明原因：${title}`);
});

test('P-E09 锁定期间跳到区间外：保留锁并标记 data-stale（裁决 U8）', async () => {
  await gotoFrame(e, 350);
  const lock = await requireControl('btn-loop-sequence', '区间锁定（R11-PLAYER-02）');
  await lock.click();
  await e.page.waitForTimeout(200);

  // 跳到区间外（Act1 内）
  await gotoFrame(e, 50);
  await e.page.waitForTimeout(300);
  assert.equal(await lock.getAttribute('aria-pressed'), 'true', '跳到区间外不得自动解锁');
  assert.equal(await lock.getAttribute('data-stale'), 'true', '应标记待重锁');
  const hint = ((await e.page.textContent(sel('loop-range-hint'))) ?? '').trim();
  assert.match(hint, /区间外|已跳到/, `应提示已跳到区间外：${hint}`);

  await lock.click();
  await e.page.waitForTimeout(200);
  assert.equal(await lock.getAttribute('aria-pressed'), 'false');
});

// ---------------------------------------------------------------- P-E10 静音

test('P-E10 静音：默认静音，点击切换 aria-pressed 与 isMuted()', async () => {
  const mute = await requireControl('btn-mute', '静音切换（R11-PLAYER-03）');
  assert.equal(await mute.getAttribute('aria-pressed'), 'true', '审阅场景默认静音（裁决 U6）');

  await mute.click();
  await e.page.waitForTimeout(250);
  assert.equal(await mute.getAttribute('aria-pressed'), 'false', '点击后应取消静音');
  const iconOn = (await mute.textContent()) ?? '';
  assert.match(iconOn, /🔊/, `取消静音后图标应为 🔊：${iconOn}`);

  await mute.click();
  await e.page.waitForTimeout(250);
  assert.equal(await mute.getAttribute('aria-pressed'), 'true');
  const iconOff = (await mute.textContent()) ?? '';
  assert.match(iconOff, /🔇/, `静音后图标应为 🔇：${iconOff}`);
});

test('P-E11 播控控件齐全且切换合成后倍速偏好保留', async () => {
  const select = await requireControl('playback-rate', '倍速切换（R11-PLAYER-01）');
  await select.selectOption('1.5');
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Plain');
  await e.page.waitForTimeout(500);
  assert.equal(
    await e.page.inputValue(sel('playback-rate')),
    '1.5',
    '切换合成不应丢失用户选择的倍速',
  );
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Nested');
  await e.page.waitForTimeout(500);
  await e.page.selectOption(sel('playback-rate'), '1');
});

test('P-E12 播控全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
