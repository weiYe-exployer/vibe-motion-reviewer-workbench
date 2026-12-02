/** COORD-01..07：坐标换算（R4 / 契约 §2）。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  viewportToComposition,
  compositionToViewport,
  rectToCompositionBox,
  bboxArea,
  clamp,
} from '../../src/shared/geometry.ts';

const COMP = {width: 2560, height: 1440};

test('COORD-01 视口与组合等大：中心点原样返回', () => {
  const p = viewportToComposition(1280, 720, {left: 0, top: 0, width: 2560, height: 1440}, COMP);
  assert.deepEqual(p, {x: 1280, y: 720});
});

test('COORD-02 等比缩小一半：视口 (640,360) → 组合 (1280,720)', () => {
  const p = viewportToComposition(640, 360, {left: 0, top: 0, width: 1280, height: 720}, COMP);
  assert.deepEqual(p, {x: 1280, y: 720});
});

test('COORD-03 有偏移：先减 left/top 再缩放', () => {
  const p = viewportToComposition(740, 410, {left: 100, top: 50, width: 1280, height: 720}, COMP);
  assert.deepEqual(p, {x: 1280, y: 720});
});

test('COORD-04 letterbox 黑边内的点映射到内容区（clamp 到 0，不返回负值）', () => {
  // 窗口 1000×1000，内容 16:9 居中：stage 1000×562.5，top=218.75
  const stage = {left: 0, top: 218.75, width: 1000, height: 562.5};
  const inBand = viewportToComposition(500, 100, stage, COMP);
  assert.equal(inBand.y, 0, '上黑边应 clamp 到 0');
  const inContent = viewportToComposition(500, 218.75 + 281.25, stage, COMP);
  assert.equal(inContent.y, 720);
});

test('COORD-05 stage 左侧外：clamp 到 0', () => {
  const p = viewportToComposition(-10, 720, {left: 0, top: 0, width: 2560, height: 1440}, COMP);
  assert.equal(p.x, 0);
});

test('COORD-06 组合 → 视口：中心点', () => {
  const p = compositionToViewport(1280, 720, {left: 0, top: 0, width: 1280, height: 720}, COMP);
  assert.deepEqual(p, {x: 640, y: 360});
});

test('COORD-07 视口 (1,1) → 组合 ≈ (2,2)，保持浮点不取整', () => {
  const p = viewportToComposition(1, 1, {left: 0, top: 0, width: 1280, height: 720}, COMP);
  assert.equal(p.x, 2);
  assert.equal(p.y, 2);
  // 正反向一致：反向再换回来应还原
  const back = compositionToViewport(p.x, p.y, {left: 0, top: 0, width: 1280, height: 720}, COMP);
  assert.equal(back.x, 1);
  assert.equal(back.y, 1);
});

test('COORD 补充：轴尺寸为 0 时该轴返回 0，不产生 Infinity/NaN', () => {
  const p = viewportToComposition(100, 100, {left: 0, top: 0, width: 0, height: 0}, COMP);
  assert.deepEqual(p, {x: 0, y: 0});
});

test('COORD 补充：越界右侧 clamp 到组合宽度', () => {
  const p = viewportToComposition(9999, 9999, {left: 0, top: 0, width: 1280, height: 720}, COMP);
  assert.deepEqual(p, {x: 2560, y: 1440});
});

test('COORD 补充：NaN 输入 clamp 到 0（clamp 的 NaN 分支）', () => {
  assert.equal(clamp(Number.NaN, 0, 100), 0);
});

test('RECT 包围盒：逐项 Math.round 换算到组合坐标（R3-PICK-08 的存盘单位）', () => {
  // 视口 1280×720 显示 2560×1440：缩放 2 倍
  const box = rectToCompositionBox(
    {left: 100, top: 50, width: 10, height: 20},
    {left: 0, top: 0, width: 1280, height: 720},
    COMP,
  );
  assert.deepEqual(box, {x: 200, y: 100, width: 20, height: 40});
});

test('RECT 包围盒：窗口 1280 时右半区元素 x 可超过 1280（证明不是 CSS 像素）', () => {
  const box = rectToCompositionBox(
    {left: 700, top: 0, width: 100, height: 100},
    {left: 0, top: 0, width: 1280, height: 720},
    COMP,
  );
  assert.ok(box.x > 1280, `期望 x > 1280，实际 ${box.x}`);
  assert.equal(box.x, 1400);
});

test('RECT 包围盒：非整数结果逐项 Math.round（Q11），不保留浮点', () => {
  // 视口宽 1281 显示 2560：scale ≈ 1.9984
  const box = rectToCompositionBox(
    {left: 5, top: 5, width: 10, height: 10},
    {left: 0, top: 0, width: 1281, height: 720},
    COMP,
  );
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    assert.ok(Number.isInteger(box[key]), `${key} 必须是整数，实际 ${box[key]}`);
  }
  assert.equal(box.x, 10); // 5 × 1.9984 = 9.992 → 10
  assert.equal(box.width, 20); // 19.984 → 20
});

test('BBOX 面积：负宽高按 0 计，不产生负面积', () => {
  assert.equal(bboxArea({width: -10, height: 20}), 0);
  assert.equal(bboxArea({width: 0, height: 100}), 0);
  assert.equal(bboxArea({width: 2560, height: 1440}), 2560 * 1440);
});
