/** 时间轴交互回归（真实鼠标/键盘输入，不派发合成事件）。
 *
 * v0.4.0（R11-SEQ-03）增补序列块交互：点块跳段、pointerdown 不触发自由拖拽、
 * 多轨播放头跨行。既有自由轨/刻度/键盘语义保持不变（保护性断言）。
 *
 * 覆盖四类此前被掩盖的问题：
 *  1. 空白轨道点击 → 跳到对应帧（真实 `page.mouse.click`）
 *  2. 拖动释放后，鼠标普通移动不得继续改写帧号（拖拽态必须结束）
 *  3. 意见刻度仍可点击选中该条意见（刻度不能因为要放行轨道点击而失效）
 *  4. 聚焦轨道后一次 ←/→ 走**一帧**；Shift+←/→ 走 15 帧
 *
 * 注意：这些用例**不使用** `dispatchEvent(new PointerEvent(...))`。
 * 合成事件会绕过真实命中测试与 React 事件系统，正好掩盖「刻度挡住轨道」
 * 与「拖拽态没结束」这两类缺陷。
 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  openE2E,
  closeE2E,
  currentFrame,
  readNotes,
  type E2E,
  MAIN,
} from './helpers.ts';

let e: E2E;

before(async () => {
  e = await openE2E('timeline', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeE2E(e);
});

beforeEach(async () => {
  for (const f of ['feedback.json', 'feedback.md']) {
    const p = path.join(e.reviewDir, f);
    if (fs.existsSync(p)) fs.rmSync(p);
  }
  await e.page.reload({waitUntil: 'load'});
  await e.page.waitForSelector('[data-composition-width]', {timeout: 30000});
  await e.page.waitForTimeout(600);
});

const TOTAL = MAIN.durationInFrames;

async function trackBox(): Promise<{x: number; y: number; width: number; height: number}> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '时间轴轨道不可见');
  return box;
}

/** 轨道上 ratio 处的页面坐标（y 取轨道中线）。 */
async function pointAtRatio(ratio: number): Promise<{x: number; y: number}> {
  const box = await trackBox();
  const clamped = Math.min(0.999, Math.max(0, ratio));
  return {x: box.x + box.width * clamped, y: box.y + box.height / 2};
}

/** 真实鼠标点击轨道上某比例位置。 */
async function clickRatio(ratio: number): Promise<void> {
  const p = await pointAtRatio(ratio);
  await e.page.mouse.click(p.x, p.y);
  await e.page.waitForTimeout(180);
}

// ---------------------------------------------------------------- 1. 空白轨道点击

test('时间轴：点击空白轨道跳到对应帧（真实鼠标点击）', async () => {
  const before = await currentFrame(e);
  assert.equal(before, 0);

  // 25% 处：期望 ≈ round(0.25 * (300-1)) = 75
  await clickRatio(0.25);
  const at25 = await currentFrame(e);
  assert.ok(Math.abs(at25 - 75) <= 2, `点击 25% 后应约 75 帧，实际 ${at25}`);

  // 75% 处：期望 ≈ round(0.75 * 299) = 224
  await clickRatio(0.75);
  const at75 = await currentFrame(e);
  assert.ok(Math.abs(at75 - 224) <= 2, `点击 75% 后应约 224 帧，实际 ${at75}`);
});

test('时间轴：点击轨道两端不越界', async () => {
  await clickRatio(0);
  assert.equal(await currentFrame(e), 0);
  await clickRatio(1);
  assert.equal(await currentFrame(e), TOTAL - 1);
});

// ---------------------------------------------------------------- 2. 拖动后不得继续跟随鼠标

test('时间轴：拖动释放后，鼠标普通移动不再改变帧号', async () => {
  const box = await trackBox();
  const y = box.y + box.height / 2;

  // 真实拖拽：按下 → 移动 → 松开
  await e.page.mouse.move(box.x + box.width * 0.2, y);
  await e.page.mouse.down();
  await e.page.mouse.move(box.x + box.width * 0.4, y, {steps: 8});
  await e.page.mouse.move(box.x + box.width * 0.6, y, {steps: 8});
  await e.page.mouse.up();
  await e.page.waitForTimeout(200);

  const afterDrag = await currentFrame(e);
  assert.ok(afterDrag > 100, `拖动后应落在约 60% 处，实际 ${afterDrag}`);

  // 松开后，在页面上随意移动鼠标（不再按键）——帧号必须纹丝不动
  await e.page.mouse.move(box.x + box.width * 0.95, y, {steps: 10});
  await e.page.waitForTimeout(150);
  await e.page.mouse.move(box.x + box.width * 0.05, y, {steps: 10});
  await e.page.waitForTimeout(150);
  await e.page.mouse.move(20, 20, {steps: 5});
  await e.page.waitForTimeout(150);

  assert.equal(
    await currentFrame(e),
    afterDrag,
    '松开鼠标后普通移动仍在跳帧：拖拽态没有结束',
  );
});

// ---------------------------------------------------------------- 3. 意见刻度可点击

test('时间轴：意见刻度仍可点击并选中该条意见', async () => {
  // 在帧 60 与帧 200 各建一条意见
  await clickRatio(60 / (TOTAL - 1));
  assert.ok(Math.abs((await currentFrame(e)) - 60) <= 2);
  await e.page.fill('[data-testid=note-text]', '刻度甲');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  await clickRatio(200 / (TOTAL - 1));
  await e.page.fill('[data-testid=note-text]', '刻度乙');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const marks = e.page.locator('.timeline__mark');
  assert.equal(await marks.count(), 2, '应有两枚意见刻度');

  // 点第一枚刻度：选中该条意见，且跳帧到它所在的帧
  await marks.nth(0).click();
  await e.page.waitForTimeout(500);

  const activeItem = e.page.locator('[data-testid=note-item].note--active');
  assert.equal(await activeItem.count(), 1, '点击刻度后没有选中任何意见');
  const activeText = (await activeItem.textContent()) ?? '';
  assert.match(activeText, /刻度甲/);

  // 点第二枚
  await marks.nth(1).click();
  await e.page.waitForTimeout(500);
  const active2 = (await e.page.locator('[data-testid=note-item].note--active').textContent()) ?? '';
  assert.match(active2, /刻度乙/);
});

test('时间轴：点刻度不会顺带把播放头挪到别处（刻度点击不触发轨道跳帧）', async () => {
  await clickRatio(60 / (TOTAL - 1));
  await e.page.fill('[data-testid=note-text]', '刻度定位');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  await clickRatio(250 / (TOTAL - 1));
  const far = await currentFrame(e);
  assert.ok(Math.abs(far - 250) <= 2, `前置：应停在约 250 帧，实际 ${far}`);

  await e.page.locator('.timeline__mark').first().click();
  await e.page.waitForTimeout(500);

  // 刻度的 pointerdown 已 stopPropagation，不应把轨道拖到刻度位置或别处。
  const after = await currentFrame(e);
  assert.ok(
    Math.abs(after - far) <= 2 || Math.abs(after - 60) <= 2,
    `点刻度后帧号跑到了 ${after}（既不是原位置 ${far}，也不是刻度帧 60）`,
  );
  assert.equal(readNotes(e.reviewDir).length, 1);
});

// ---------------------------------------------------------------- 4. 键盘：一次一帧 / Shift 15 帧

test('时间轴：聚焦轨道后一次 → 走一帧（不得同时触发全局快捷键走两帧）', async () => {
  await clickRatio(100 / (TOTAL - 1));
  const base = await currentFrame(e);
  assert.ok(Math.abs(base - 100) <= 2, `前置：应停在约 100 帧，实际 ${base}`);

  const track = e.page.locator('[data-testid=timeline-track]');
  await track.focus();
  assert.equal(
    await e.page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
    'timeline-track',
    '轨道未获得焦点',
  );

  await e.page.keyboard.press('ArrowRight');
  await e.page.waitForTimeout(150);
  assert.equal(await currentFrame(e), base + 1, '一次 → 应只前进 1 帧');

  await e.page.keyboard.press('ArrowLeft');
  await e.page.waitForTimeout(150);
  assert.equal(await currentFrame(e), base, '一次 ← 应只后退 1 帧');

  await e.page.keyboard.press('ArrowLeft');
  await e.page.waitForTimeout(150);
  assert.equal(await currentFrame(e), base - 1, '再一次 ← 应再后退 1 帧');
});

test('时间轴：快速连按 → 不丢步也不多走（旧帧回声不得覆盖目标帧）', async () => {
  await clickRatio(100 / (TOTAL - 1));
  const base = await currentFrame(e);
  assert.ok(Math.abs(base - 100) <= 2, `前置：应停在约 100 帧，实际 ${base}`);

  await e.page.locator('[data-testid=timeline-track]').focus();
  // 不等每一帧落定，连续 5 次；seek 的旧帧回声若被当成新帧上报会来回振荡。
  for (let i = 0; i < 5; i++) await e.page.keyboard.press('ArrowRight');
  await e.page.waitForTimeout(600);
  assert.equal(await currentFrame(e), base + 5, '连按 5 次 → 应精确前进 5 帧');

  // 停稳后再等一会，帧号不得因残留回声继续漂移
  await e.page.waitForTimeout(500);
  assert.equal(await currentFrame(e), base + 5, '停稳后帧号仍在漂移（seek 回声振荡）');
});

test('时间轴：Shift+→ / Shift+← 走 15 帧', async () => {
  await clickRatio(100 / (TOTAL - 1));
  const base = await currentFrame(e);
  await e.page.locator('[data-testid=timeline-track]').focus();

  await e.page.keyboard.press('Shift+ArrowRight');
  await e.page.waitForTimeout(150);
  assert.equal(await currentFrame(e), base + 15, 'Shift+→ 应前进 15 帧');

  await e.page.keyboard.press('Shift+ArrowLeft');
  await e.page.waitForTimeout(150);
  assert.equal(await currentFrame(e), base, 'Shift+← 应后退 15 帧');
});

test('时间轴：键盘在两端不越界', async () => {
  await clickRatio(0);
  await e.page.locator('[data-testid=timeline-track]').focus();
  await e.page.keyboard.press('ArrowLeft');
  await e.page.waitForTimeout(120);
  assert.equal(await currentFrame(e), 0);

  await clickRatio(1);
  await e.page.locator('[data-testid=timeline-track]').focus();
  await e.page.keyboard.press('ArrowRight');
  await e.page.waitForTimeout(120);
  assert.equal(await currentFrame(e), TOTAL - 1);
});

test('时间轴：焦点在文本输入框时，方向键不移动帧（避免打字误跳）', async () => {
  await clickRatio(100 / (TOTAL - 1));
  const base = await currentFrame(e);
  await e.page.fill('[data-testid=note-text]', 'abc');
  await e.page.locator('[data-testid=note-text]').focus();
  await e.page.keyboard.press('ArrowRight');
  await e.page.waitForTimeout(150);
  assert.equal(await currentFrame(e), base, '输入框内的方向键不应移动播放头');
});

// ---------------------------------------------------------------- 5. 序列块（R11-SEQ-03）

/** 底部第一个序列块（夹具 `e2e` 的 Rich 合成有 Hero/Ghost/Pic 三个平级序列）。 */
function firstSequenceBlock() {
  return e.page.locator('[data-testid=timeline-sequence]').first();
}

test('时间轴：序列块存在且可点击跳段（真实鼠标）', async () => {
  const block = firstSequenceBlock();
  try {
    await block.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=timeline-sequence]：序列多轨尚未实现（R11-SEQ-03）');
  }
  const key = await block.getAttribute('data-sequence-key');
  assert.ok(key && key.length > 0, '序列块缺 data-sequence-key');

  // 先跳到序列外/中段，再点块，帧应回到块起点。
  await clickRatio(0.8);
  await block.click();
  await e.page.waitForTimeout(400);
  const frame = await currentFrame(e);
  const absFrom = Number(
    (await block.evaluate((n) => n.getAttribute('style')))?.match(/left:\s*([\d.]+)%/)?.[1] ?? NaN,
  );
  assert.ok(Number.isFinite(absFrom), '序列块缺 left 百分比');
  assert.ok(
    Math.abs(frame - Math.round((absFrom / 100) * (TOTAL - 1))) <= 2,
    `点序列块应跳到块起点附近，实际帧 ${frame}（left=${absFrom}%）`,
  );
});

test('时间轴：序列块 pointerdown 不触发自由拖拽（按下不动）', async () => {
  const block = firstSequenceBlock();
  await block.waitFor({state: 'visible', timeout: 5000});
  await clickRatio(0.5);
  const before = await currentFrame(e);

  const box = await block.boundingBox();
  assert.ok(box, '序列块不可见');
  await e.page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await e.page.mouse.down();
  await e.page.waitForTimeout(120);
  const during = await currentFrame(e);
  await e.page.mouse.up();
  await e.page.waitForTimeout(200);

  // 按下序列块允许「跳块起点」，但不得被自由拖拽轨改成按下位置的帧。
  const dragFrame = Math.round(0.5 * (TOTAL - 1));
  const blockStart = Math.round(
    (Number((await block.getAttribute('style'))?.match(/left:\s*([\d.]+)%/)?.[1] ?? 0) / 100) *
      (TOTAL - 1),
  );
  assert.ok(
    during === before || Math.abs(during - blockStart) <= 2,
    `按下序列块把帧改到了 ${during}（原帧 ${before}，块起点 ${blockStart}，拖拽位置约 ${dragFrame}）`,
  );
});

test('时间轴：序列块上水平拖动可自由跳帧且不回弹到块起点，单点仍跳块起点', async () => {
  const block = firstSequenceBlock();
  await block.waitFor({state: 'visible', timeout: 5000});
  await clickRatio(0.1);

  const trackBox = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  const blockBox = await block.boundingBox();
  assert.ok(trackBox && blockBox, '轨道或序列块不可见');

  // 在序列块上按下并水平拖动到轨道 70% 处松开，播放头应停在 ~70%，不得被 onClick 拉回块起点（0）。
  const startX = blockBox.x + Math.min(blockBox.width * 0.2, 40);
  const y = blockBox.y + blockBox.height / 2;
  const endX = trackBox.x + trackBox.width * 0.7;
  await e.page.mouse.move(startX, y);
  await e.page.mouse.down();
  await e.page.mouse.move(endX, y, {steps: 10});
  await e.page.mouse.up();
  await e.page.waitForTimeout(350);

  const dragged = await currentFrame(e);
  const expected = Math.round(0.7 * (TOTAL - 1));
  assert.ok(
    Math.abs(dragged - expected) <= 5,
    `在序列块上拖到 70%（约 ${expected} 帧），实际停在 ${dragged}`,
  );

  // 随后普通点击同一序列块，仍应跳回块起点。
  await block.click();
  await e.page.waitForTimeout(350);
  const clicked = await currentFrame(e);
  const absFrom = Number(
    (await block.getAttribute('style'))?.match(/left:\s*([\d.]+)%/)?.[1] ?? 0,
  );
  const blockStart = Math.round((absFrom / 100) * (TOTAL - 1));
  assert.ok(
    Math.abs(clicked - blockStart) <= 2,
    `拖动后再单点序列块应跳回块起点（约 ${blockStart} 帧），实际 ${clicked}`,
  );
});

test('时间轴：播放头跨全部序列行', async () => {
  const head = await e.page.locator('.timeline__head').boundingBox();
  const stack = await e.page.locator('.timeline__stack').boundingBox();
  assert.ok(head && stack, '播放头或 stack 不可见');
  assert.ok(
    head!.height >= stack!.height - 2,
    `播放头高 ${head!.height} 未覆盖 stack 高 ${stack!.height}`,
  );
});
