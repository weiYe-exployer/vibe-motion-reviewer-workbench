/** R2 渲染与播放 + R8 画幅范围（E2E）。 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openE2E, closeE2E, currentFrame, seekToFrame, type E2E, MAIN} from './helpers.ts';

let e: E2E;

before(async () => {
  e = await openE2E('r2', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeE2E(e);
});

test('R2-COMP-01 合成选择器列出全部 3 个合成', async () => {
  const options = await e.page.$$eval('[data-testid=composition-select] option', (nodes) =>
    nodes.map((n) => ({
      value: (n as HTMLOptionElement).value,
      disabled: (n as HTMLOptionElement).disabled,
    })),
  );
  assert.equal(options.length, 3);
  assert.deepEqual(
    options.map((o) => o.value).sort(),
    ['Plain-16x9', 'Portrait-3x4', 'Rich-16x9'],
  );
});

// 口径演进（v0.3.0，实现设计 §3.7 / 裁决 U8）：R8-SCOPE-01 断言的是「v1 只支持 16:9」
// 这一已被 R9 废止的范围约束。按需求变更改写为 R9-ASPECT-01：非 16:9 可选且可渲染，
// 旧断言（disabled === true / 「仅支持 16:9」）不得以跳过或放宽的形式保留。
test('R9-ASPECT-01 非 16:9 合成可选、可渲染，并可保存独立意见', async () => {
  const portrait = await e.page.$eval(
    '[data-testid=composition-select] option[value="Portrait-3x4"]',
    (n) => ({disabled: (n as HTMLOptionElement).disabled, text: n.textContent ?? ''}),
  );
  assert.equal(portrait.disabled, false, `Portrait-3x4 仍被禁用：${portrait.text}`);
  assert.doesNotMatch(portrait.text, /仅支持 16:9/);

  const rich = await e.page.$eval(
    '[data-testid=composition-select] option[value="Rich-16x9"]',
    (n) => (n as HTMLOptionElement).disabled,
  );
  assert.equal(rich, false);

  // 选中 3:4：舞台比例 ≈ 3:4，画面渲染出 PORTRAIT 标记
  await e.page.selectOption('[data-testid=composition-select]', 'Portrait-3x4');
  await e.page.waitForTimeout(1200);
  const stage = await e.stage();
  assert.ok(
    Math.abs(stage.width / stage.height - 3 / 4) < 0.02,
    `舞台比例 ${(stage.width / stage.height).toFixed(3)} 不是 3:4`,
  );
  const text = await e.page.evaluate(() => document.body.innerText);
  assert.match(text, /PORTRAIT/);
  assert.equal(await currentFrame(e), 0, '切换画幅后帧应归零');

  // 可点选并保存独立意见：落盘 compositionId 为 Portrait-3x4
  await e.page.click('[data-testid=btn-pick]');
  await e.page.waitForSelector('[data-testid=hit-layer]');
  await e.page.fill('[data-testid=note-text]', '竖屏 3:4 意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);
  const feedbackPath = `${e.reviewDir}/feedback.json`;
  const notes = JSON.parse(fs.readFileSync(feedbackPath, 'utf8')) as Array<{
    text: string;
    compositionId: string;
  }>;
  const saved = notes.find((n) => n.text === '竖屏 3:4 意见');
  assert.ok(saved, '竖屏意见未落盘');
  assert.equal(saved!.compositionId, 'Portrait-3x4');

  // 复位到主合成，后续用例依赖 16:9
  await e.page.selectOption('[data-testid=composition-select]', 'Rich-16x9');
  await e.page.waitForTimeout(1200);
});

test('R2-COMP-02 主合成渲染出画面，舞台宽高比 ≈ 16:9', async () => {
  const stage = await e.stage();
  assert.ok(stage.width > 100 && stage.height > 100, '舞台尺寸过小');
  const ratio = stage.width / stage.height;
  assert.ok(Math.abs(ratio - 16 / 9) < 0.02, `宽高比 ${ratio.toFixed(3)} 不是 16:9`);
});

test('R2-COMP-04 逐帧：下一帧 +1，上一帧回到原帧', async () => {
  await seekToFrame(e, 10, MAIN.durationInFrames);
  const base = await currentFrame(e);
  await e.page.click('[data-testid=btn-next-frame]');
  await e.page.waitForTimeout(300);
  assert.equal(await currentFrame(e), base + 1);
  await e.page.click('[data-testid=btn-prev-frame]');
  await e.page.waitForTimeout(300);
  assert.equal(await currentFrame(e), base);
});

test('R2-COMP-03 播放：帧号随时间递增', async () => {
  await seekToFrame(e, 0, MAIN.durationInFrames);
  await e.page.click('[data-testid=btn-play]');
  await e.page.waitForTimeout(700);
  const first = await currentFrame(e);
  await e.page.waitForTimeout(700);
  const second = await currentFrame(e);
  await e.page.click('[data-testid=btn-play]'); // 暂停
  assert.ok(second > first, `播放中帧号未递增：${first} → ${second}`);
});

test('R2-COMP-05 点时间轴 50% → 跳到约 duration/2（±2%）', async () => {
  await seekToFrame(e, Math.floor(MAIN.durationInFrames / 2), MAIN.durationInFrames);
  const frame = await currentFrame(e);
  const expected = MAIN.durationInFrames * 0.5;
  const tolerance = MAIN.durationInFrames * 0.02;
  assert.ok(
    Math.abs(frame - expected) <= tolerance,
    `帧 ${frame} 与期望 ${expected} 偏差超过 ${tolerance}`,
  );
});

test('R2-COMP-07 第 0 帧点「上一帧」不越界', async () => {
  await seekToFrame(e, 0, MAIN.durationInFrames);
  await e.page.click('[data-testid=btn-first]');
  await e.page.waitForTimeout(200);
  await e.page.click('[data-testid=btn-prev-frame]');
  await e.page.waitForTimeout(300);
  assert.equal(await currentFrame(e), 0);
});

test('R2-COMP-08 最后一帧点「下一帧」不越界', async () => {
  await e.page.click('[data-testid=btn-last]');
  await e.page.waitForTimeout(300);
  const last = await currentFrame(e);
  assert.equal(last, MAIN.durationInFrames - 1);
  await e.page.click('[data-testid=btn-next-frame]');
  await e.page.waitForTimeout(300);
  assert.equal(await currentFrame(e), MAIN.durationInFrames - 1);
});

test('R2-COMP-09 帧率与总帧显示正确（30fps / 300）', async () => {
  const readout = (await e.page.textContent('[data-testid=frame-readout]'))?.trim();
  assert.ok(readout !== undefined);
  const topbar = (await e.page.textContent('.topbar__readout')) ?? '';
  assert.match(topbar, /30fps/);
  assert.match(topbar, /\/ 300/);
});

test('R2-COMP-10 点选模式开启时，点时间轴仍能跳帧且不产生指纹', async () => {
  await seekToFrame(e, 0, MAIN.durationInFrames);
  await e.page.click('[data-testid=btn-pick]');
  await e.page.waitForSelector('[data-testid=hit-layer]');

  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box);
  await e.page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await e.page.waitForTimeout(500);

  const frame = await currentFrame(e);
  assert.ok(Math.abs(frame - 150) <= 6, `点时间轴未跳帧，当前 ${frame}`);

  // 点选模式仍在，但不应因点时间轴产生指纹（面板仍显示「整帧」）
  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(panel, /整帧/);
  await e.page.click('[data-testid=btn-pick]'); // 关闭
});

test('R2-COMP-06 切换到 Plain-16x9 能渲染', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Plain-16x9');
  await e.page.waitForTimeout(1200);
  const stage = await e.stage();
  assert.ok(stage.width > 100);
  const text = await e.page.evaluate(() => document.body.innerText);
  assert.match(text, /PLAIN/);
  await e.page.selectOption('[data-testid=composition-select]', 'Rich-16x9');
  await e.page.waitForTimeout(1200);
});

test('R2 验收：全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
