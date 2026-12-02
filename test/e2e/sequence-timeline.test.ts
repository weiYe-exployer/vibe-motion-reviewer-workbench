/** R11-SEQ-03 底部时间轴多轨 E2E（T-E01…T-E07）。
 *
 * 覆盖：多轨存在与比例、点击序列块跳转、pointerdown 不触发自由拖拽、
 * 深度 > 2 收敛到第 3 行、整栈高度上限、播放头跨行、零序列回退单轨。
 *
 * 基线（v0.3.0）预期红：`timeline-sequence-row` / `timeline-sequence` 不存在，
 * `.timeline__shot` 仍是旧镜头色带。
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
  e = await openSeqE2E('seq-timeline', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeSeqE2E(e);
});

beforeEach(async () => {
  await resetNotes(e);
});

const sel = (testid: string) => `[data-testid=${testid}]`;

function seqBlock(key: string) {
  return e.page.locator(`[data-testid=timeline-sequence][data-sequence-key="${key}"]`);
}

// ---------------------------------------------------------------- T-E01 多轨存在

test('T-E01 多轨：3 行序列轨，深度 0/1/2 各一行', async () => {
  const rows = e.page.locator(sel('timeline-sequence-row'));
  try {
    await rows.first().waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=timeline-sequence-row]：多轨时间轴尚未实现（R11-SEQ-03）');
  }
  assert.equal(await rows.count(), 3, '应为 depth 0..2 三行');
  const depths = await rows.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-depth')));
  assert.deepEqual(depths.sort(), ['0', '1', '2']);
});

test('T-E02 序列块：可见序列全部渲染，深度 ≥ 2 收敛到第 3 行', async () => {
  const keys = await e.page.$$eval('[data-testid=timeline-sequence]', (nodes) =>
    nodes.map((n) => n.getAttribute('data-sequence-key') ?? ''),
  );
  assert.ok(keys.includes('Act1#0'), `缺少 Act1#0：${JSON.stringify(keys)}`);
  assert.ok(keys.includes('Acts#0/ShotB#0'));
  assert.ok(keys.includes('Conditional#0'));

  // 深度 ≥ 2 的节点（Beat、HiddenChild 压平后为 0、ShotA/ShotB 为 1）只出现在第 3 行。
  const beatRow = await seqBlock('Act1#0/Scene#0/Beat#0').evaluate(
    (n) => n.closest('[data-testid=timeline-sequence-row]')?.getAttribute('data-depth'),
  );
  assert.equal(beatRow, '2', '深度 2 的块应渲染在第 3 行');
});

test('T-E03 位置比例：left/width 按 absFrom/absDuration 换算（480 帧）', async () => {
  const styleOf = async (key: string) => (await seqBlock(key).getAttribute('style')) ?? '';
  const shotB = await styleOf('Acts#0/ShotB#0');
  // ShotB [340,400)：left = 340/480 ≈ 70.83%，width = 60/480 = 12.5%
  assert.match(shotB, /left:\s*70\.8/, `ShotB left 不符：${shotB}`);
  assert.match(shotB, /width:\s*12\.5/, `ShotB width 不符：${shotB}`);

  const act1 = await styleOf('Act1#0');
  assert.match(act1, /left:\s*0/, `Act1 应从 0 开始：${act1}`);
  assert.match(act1, /width:\s*25/, `Act1 宽度应为 120/480 = 25%：${act1}`);
});

// ---------------------------------------------------------------- T-E04 点击跳转

test('T-E04 点序列块：seekTo(absFrom) 并暂停，不触发自由拖拽', async () => {
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(300);
  await seqBlock('Acts#0/ShotB#0').click();
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 340, '点 ShotB 块应跳到 340');
  assert.equal((await e.page.textContent(sel('btn-play')))?.trim(), '播放', '跳转后应暂停');

  // pointerdown 必须 stopPropagation：按下不松开（只触发 pointerdown）后，
  // 播放头不应被自由拖拽轨改写。
  await gotoFrame(e, 100);
  const block = seqBlock('Acts#0/ShotA#0');
  const box = await block.boundingBox();
  assert.ok(box, '序列块不可见');
  await e.page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await e.page.mouse.down();
  await e.page.waitForTimeout(150);
  const duringPress = await currentFrame(e.page);
  await e.page.mouse.up();
  await e.page.waitForTimeout(200);
  assert.ok(
    duringPress === 100 || duringPress === 300,
    `按下序列块把帧改到了 ${duringPress}（既不是原帧 100，也不是块起点 300）`,
  );
});

// ---------------------------------------------------------------- T-E05 高度与播放头

test('T-E05 整栈高度 ≤ 46px，播放头跨全部行', async () => {
  const stack = await e.page.locator('.timeline__stack').boundingBox();
  assert.ok(stack, 'timeline__stack 不可见');
  assert.ok(stack!.height <= 46 + 1, `整栈高度 ${stack!.height} 超过 46px`);

  const head = await e.page.locator('.timeline__head').boundingBox();
  assert.ok(head, '播放头不可见');
  assert.ok(
    head!.height >= stack!.height - 2,
    `播放头高 ${head!.height} 未覆盖 stack 高 ${stack!.height}`,
  );
});

test('T-E06 退役：timeline-act-row / timeline-shot-row / .timeline__shot 不再渲染', async () => {
  assert.equal(await e.page.locator(sel('timeline-act-row')).count(), 0);
  assert.equal(await e.page.locator(sel('timeline-shot-row')).count(), 0);
  assert.equal(await e.page.locator('.timeline__shot').count(), 0);
});

// ---------------------------------------------------------------- T-E07 回退单轨

test('T-E07 零序列回退单轨：无序列行，自由轨/刻度/播放头仍在', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Plain');
  await e.page.waitForTimeout(600);

  assert.equal(await e.page.locator(sel('timeline-sequence-row')).count(), 0);
  assert.equal(await e.page.locator(sel('timeline-sequence')).count(), 0);

  const track = await e.page.locator(sel('timeline-track')).boundingBox();
  assert.ok(track, '无序列时自由轨必须仍在');
  assert.ok(await e.page.locator('.timeline__head').isVisible(), '播放头必须仍在');

  // 自由轨仍可跳帧（90 帧合成，点 50% ≈ 45）。
  await e.page.mouse.click(track!.x + track!.width * 0.5, track!.y + track!.height / 2);
  await e.page.waitForTimeout(400);
  const frame = await currentFrame(e.page);
  assert.ok(Math.abs(frame - 45) <= 3, `点 50% 应到约 45，实际 ${frame}`);

  // 不出现任何「缺少时间轴」提示。
  const body = await e.page.evaluate(() => document.body.innerText);
  assert.doesNotMatch(body, /timeline\.json/);
  assert.doesNotMatch(body, /无可用时间轴/);
});
