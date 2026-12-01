/** 第二幕「表盘外圈 / 齿轮外缘 / 齿尖」点选回归（真实鼠标，示例项目）。
 *
 * 背景：用户报告第二幕**纯描边**的表盘外圈、齿轮外缘与齿尖点不中。
 * 根因在命中链的 SVG 判定：`getComputedStyle(el).strokeWidth` 是带单位的字符串
 * （`"3px"`），`Number("3px")` 是 `NaN`，`NaN > 0` 为 false，
 * 于是所有 `fill:none` 的描边元素被判成「没画东西」而被跳过。
 *
 * 本文件只做**黑盒**验证：用真实 `page.mouse` 点实际画出来的像素，
 * 通过落盘的 `feedback.json` 观察命中结果（与 pick.test.ts 的观察方式一致）。
 * 断言分成三组：
 *   1. 描边可点中（表盘外圈多个角度、齿轮外圈、齿尖）
 *   2. 空心/空白处不误选（表盘内部、两齿之间的外圈空白）
 *   3. 原有目标不回退（齿轮中心、指针）
 *
 * 夹具用仓库自带的 `examples/review-animation`，写入一律走 `~/tmp` 唯一 review-dir。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {openE2EProject, enablePicking, readNotes, type CliE2E} from './helpers.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const EXAMPLE = path.join(REPO, 'examples/review-animation');
const TIMELINE_SRC = path.join(EXAMPLE, 'timeline.json');

const COMP = 'ReviewDemo-16x9';
/** 示例总帧数（A1 90 + A2 300）。第二幕为 [90, 390)。 */
const TOTAL = 390;
/** 第二幕起始帧：齿轮旋转按幕内帧号计算。 */
const ACT2_START = 90;

/** 第二幕几何（与 examples/review-animation/src/Act2.tsx 一致）。 */
const GEAR = {cx: 760, cy: 540, discR: 196, strokeW: 10, toothOuterR: 224, toothInnerR: 184};
const GAUGE = {cx: 1360, cy: 420, rimR: 168, strokeW: 3};

/** 齿轮第 frame 帧的旋转角（第二幕从 90 帧起算，每帧 0.8°）。 */
function gearRotation(frame: number): number {
  return ((frame - ACT2_START) / 30) * 24;
}

/** 极坐标 → 合成坐标（0° 指向正上方，顺时针）。 */
function polar(cx: number, cy: number, r: number, deg: number): {x: number; y: number} {
  const rad = (deg * Math.PI) / 180;
  return {x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad)};
}

let e: CliE2E;

before(async () => {
  e = await openE2EProject({
    projectDir: EXAMPLE,
    timelineSource: TIMELINE_SRC,
    viewport: {width: 1440, height: 900},
  });
});

after(async () => {
  if (e) {
    await e.context.close();
    await e.browser.close();
    await e.stopCli();
  }
});

/** 精确跳到某帧：真实鼠标点轨道 + 聚焦轨道用方向键收敛残差。 */
async function gotoFrame(target: number): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '时间轴轨道不可见');
  await e.page.mouse.click(
    box.x + box.width * Math.min(0.999, target / (TOTAL - 1)),
    box.y + box.height / 2,
  );
  await e.page.waitForTimeout(200);
  for (let i = 0; i < 200; i++) {
    const current = await currentFrame();
    if (current === target) break;
    await e.page.locator('[data-testid=timeline-track]').focus();
    await e.page.keyboard.press(current < target ? 'ArrowRight' : 'ArrowLeft');
    await e.page.waitForTimeout(35);
  }
  assert.equal(await currentFrame(), target, `未能跳到帧 ${target}`);
}

async function currentFrame(): Promise<number> {
  const text = (await e.page.textContent('[data-testid=frame-readout]')) ?? '';
  return Number(text.trim());
}

let seq = 0;

/** 在合成坐标 (cx, cy) 处用真实鼠标点选并保存，返回落盘的指纹（未命中时为 null）。 */
async function pickAt(cx: number, cy: number): Promise<any | null> {
  const vp = await e.at(cx, cy);
  await e.page.mouse.move(vp.x, vp.y);
  await e.page.waitForTimeout(80);
  await e.page.mouse.click(vp.x, vp.y);
  await e.page.waitForTimeout(200);

  const text = `act2-edge-${seq++}`;
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(500);

  const note = readNotes(e.reviewDir).find((n) => n.text === text);
  assert.ok(note, `意见未落盘：${text}`);
  return note.fingerprint ?? null;
}

/** 让舞台按当前视口重新测量（缩放用例）。 */
async function settleStage(): Promise<void> {
  await e.page.waitForTimeout(500);
  await e.page.waitForSelector('[data-composition-width]', {timeout: 10000});
}

// ---------------------------------------------------------------- 1. 描边可点中

test('第二幕：表盘外圈描边（fill:none）在多个角度都能点中', async () => {
  await gotoFrame(240);
  await enablePicking(e.page);

  // 避开刻度线（刻度在 -120°..120° 每 10°，帧 240 时指针指正上方）：
  // 45° / 180° / 315° 都落在纯描边带上。
  for (const deg of [45, 180, 315]) {
    const p = polar(GAUGE.cx, GAUGE.cy, GAUGE.rimR, deg);
    const fp = await pickAt(p.x, p.y);
    assert.ok(fp, `表盘外圈 ${deg}° 未命中任何元素（描边被判成「没画东西」）`);
    assert.equal(fp.tagName, 'circle', `表盘外圈 ${deg}° 命中了 ${fp.tagName}`);
    assert.equal(fp.dataReviewId, 'act2-gauge-rim', `表盘外圈 ${deg}° 命中了 ${fp.dataReviewId}`);
    assert.equal(fp.attributes?.fill, 'none', '表盘外圈应是 fill:none 的纯描边圆');
    assert.equal(fp.attributes?.stroke, '#3a2a16');
    assert.match(fp.sourceLocation?.file ?? '', /Act2\.tsx$/);
  }
});

test('第二幕：齿轮外缘描边（两齿之间）可点中', async () => {
  const frame = 240;
  await gotoFrame(frame);
  await enablePicking(e.page);

  const rot = gearRotation(frame);
  // 相邻两齿的中间角，半径正好落在圆盘描边带（r=196，描边宽 10）内。
  const p = polar(GEAR.cx, GEAR.cy, GEAR.discR, rot + 11.25);
  const fp = await pickAt(p.x, p.y);
  assert.ok(fp, '齿轮外缘未命中任何元素');
  assert.equal(fp.tagName, 'circle', `齿轮外缘命中了 ${fp.tagName}`);
  assert.equal(fp.dataReviewId, 'act2-gear');
  assert.equal(fp.attributes?.stroke, '#ff9a3c');
  assert.ok(fp.bbox.width > 0 && fp.bbox.height > 0);
});

test('第二幕：齿尖（两个不同的齿）可点中', async () => {
  const frame = 240;
  await gotoFrame(frame);
  await enablePicking(e.page);

  const rot = gearRotation(frame);
  // 齿尖是 rect 的最外沿：齿中心半径 218 仍在 rect 内（rect 覆盖 r=184..224）。
  for (const tooth of [0, 22.5]) {
    const p = polar(GEAR.cx, GEAR.cy, 218, rot + tooth);
    const fp = await pickAt(p.x, p.y);
    assert.ok(fp, `齿尖 ${tooth}° 未命中任何元素`);
    assert.equal(fp.tagName, 'rect', `齿尖 ${tooth}° 命中了 ${fp.tagName}`);
    assert.equal(fp.dataReviewId, 'act2-gear', '齿尖应归并到齿轮的 data-review-id');
    assert.equal(fp.attributes?.fill, '#ff9a3c');
  }
});

// ---------------------------------------------------------------- 2. 不同帧 / 不同缩放

test('第二幕：换帧后（齿轮转 56°）外缘与齿尖仍按新角度可点中', async () => {
  const frame = 310;
  await gotoFrame(frame);
  await enablePicking(e.page);

  const rot = gearRotation(frame);
  assert.notEqual(rot % 360, gearRotation(240) % 360, '两帧齿轮角度应不同');

  const rim = polar(GEAR.cx, GEAR.cy, GEAR.discR, rot + 11.25);
  const rimFp = await pickAt(rim.x, rim.y);
  assert.ok(rimFp, `帧 ${frame} 齿轮外缘未命中`);
  assert.equal(rimFp.dataReviewId, 'act2-gear');
  assert.equal(rimFp.tagName, 'circle');

  const tip = polar(GEAR.cx, GEAR.cy, 218, rot);
  const tipFp = await pickAt(tip.x, tip.y);
  assert.ok(tipFp, `帧 ${frame} 齿尖未命中`);
  assert.equal(tipFp.dataReviewId, 'act2-gear');
  assert.equal(tipFp.tagName, 'rect');
});

test('第二幕：缩小舞台后（视口 1100×760）描边与齿尖仍可点中', async () => {
  const frame = 240;
  await gotoFrame(frame);
  await e.page.setViewportSize({width: 1100, height: 760});
  await settleStage();
  await enablePicking(e.page);

  const stage = await e.stage();
  assert.ok(stage.scale > 0 && stage.scale < 0.5375, `舞台缩放未变小：${stage.scale}`);

  const gauge = polar(GAUGE.cx, GAUGE.cy, GAUGE.rimR, 180);
  const gaugeFp = await pickAt(gauge.x, gauge.y);
  assert.ok(gaugeFp, '缩小后表盘外圈未命中');
  assert.equal(gaugeFp.dataReviewId, 'act2-gauge-rim');

  const rot = gearRotation(frame);
  const tip = polar(GEAR.cx, GEAR.cy, 218, rot);
  const tipFp = await pickAt(tip.x, tip.y);
  assert.ok(tipFp, '缩小后齿尖未命中');
  assert.equal(tipFp.dataReviewId, 'act2-gear');
  assert.equal(tipFp.tagName, 'rect');

  // 复位视口，后续用例按原始尺寸继续
  await e.page.setViewportSize({width: 1440, height: 900});
  await settleStage();
});

// ---------------------------------------------------------------- 3. 空心/空白不误选

test('第二幕：表盘内部空心处不误选外圈（明确拒绝，不是选到圆边）', async () => {
  await gotoFrame(240);
  await enablePicking(e.page);

  // 半径 100 处：在描边（168±1.5）内侧，画面上是背景网格，没有任何元素。
  const p = polar(GAUGE.cx, GAUGE.cy, 100, 45);
  const fp = await pickAt(p.x, p.y);

  assert.equal(fp, null, `空心内部不应命中任何元素，实际命中 ${fp?.tagName}/${fp?.dataReviewId}`);
  const hint = (await e.page.textContent('.transport__hint')) ?? '';
  assert.match(
    hint,
    /没有可选元素|只有铺满画面的背景/,
    `未命中时应给出明确拒绝提示，实际：${hint}`,
  );
});

test('第二幕：两齿之间的外圈空白不误选齿轮', async () => {
  const frame = 240;
  await gotoFrame(frame);
  await enablePicking(e.page);

  const rot = gearRotation(frame);
  // r=210 已在圆盘描边外沿（201）之外，又在两齿之间的空隙里 → 纯背景。
  const p = polar(GEAR.cx, GEAR.cy, 210, rot + 11.25);
  const fp = await pickAt(p.x, p.y);
  assert.equal(fp, null, `齿间空白不应命中齿轮，实际命中 ${fp?.tagName}/${fp?.dataReviewId}`);
});

// ---------------------------------------------------------------- 4. 原有目标不回退

test('第二幕：齿轮中心仍可点中（act2-gear，实心轴）', async () => {
  await gotoFrame(240);
  await enablePicking(e.page);

  const fp = await pickAt(GEAR.cx, GEAR.cy);
  assert.ok(fp, '齿轮中心未命中');
  assert.equal(fp.tagName, 'circle');
  assert.equal(fp.dataReviewId, 'act2-gear');
  assert.equal(fp.attributes?.fill, '#ffd489');
});

test('第二幕：指针在帧 240 可点中；换到帧 310 同一坐标不再命中（确实随帧扫动）', async () => {
  await gotoFrame(240);
  await enablePicking(e.page);

  // 帧 240 指针指正上方（第二幕第 150 帧，扫动中位），指针 rect 覆盖 (1360, 349)。
  const fp = await pickAt(1360, 349);
  assert.ok(fp, '帧 240 指针未命中');
  assert.equal(fp.tagName, 'rect');
  assert.equal(fp.dataReviewId, 'act2-needle');

  await gotoFrame(310);
  await enablePicking(e.page);
  const moved = await pickAt(1360, 349);
  assert.ok(
    !moved || moved.dataReviewId !== 'act2-needle',
    '帧 310 指针已扫走，同一坐标却仍命中指针：指针没有随帧移动',
  );
});

test('第二幕：全屏背景仍不产生元素指纹（负向用例保留）', async () => {
  await gotoFrame(240);
  await enablePicking(e.page);

  const fp = await pickAt(960, 1000);
  assert.equal(fp, null, `全屏背景不应产生指纹，实际命中 ${fp?.tagName}/${fp?.dataReviewId}`);

  const hint = (await e.page.textContent('.transport__hint')) ?? '';
  assert.match(hint, /没有可选元素|只有铺满画面的背景/);
});

// ---------------------------------------------------------------- 5. 全程无页面错误

test('第二幕点选回归：全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
