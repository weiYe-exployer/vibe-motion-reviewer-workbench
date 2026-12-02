/** R9-ASPECT 任意画幅 E2E（A-E01…A-E12）。
 *
 * 夹具 `test/fixtures/aspect-nav`：6 个尺寸合法合成（含 16:9 / 4:3 / 9:16 / 1:1 / 21:9），
 * `Scene-Nav-Intro` 刻意声明在最前，两级 `<Folder>`，单合成时间轴。
 *
 * 基线（v0.2.0 实现）预期红点：
 *  - A-E01 / A-E03 / A-E05 / A-E06 / A-E11：非 16:9 选项 `disabled`，门禁未解除；
 *  - A-E04：21:9 无法选中（选项禁用），且布局无 `min-width:0` 收缩保护；
 *  - A-E10：无 `data-min-clamped` 最小选中框。
 * 正向对照（基线即应通过）：A-E02 默认合成、A-E08 低缩放词间隙命中、A-E12 零 console error。
 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  openNavE2E,
  closeNavE2E,
  resetNotes,
  enablePicking,
  clickAt,
  selectComposition,
  currentFrame,
  readNotes,
  MAIN,
  AT,
  CENTER,
  type NavE2E,
} from './nav-helpers.ts';

let e: NavE2E;

before(async () => {
  e = await openNavE2E('aspect', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeNavE2E(e);
});

beforeEach(async () => {
  await resetNotes(e);
});

/** 读取 `<select>` 的全部选项。 */
async function options() {
  return e.page.$$eval('[data-testid=composition-select] option', (nodes) =>
    nodes.map((n) => ({
      value: (n as HTMLOptionElement).value,
      disabled: (n as HTMLOptionElement).disabled,
      text: n.textContent ?? '',
    })),
  );
}

/** 断言某选项可选（给出可读失败信息，而不是 Playwright 的 selectOption 异常）。 */
async function assertOptionEnabled(id: string): Promise<void> {
  const all = await options();
  const opt = all.find((o) => o.value === id);
  assert.ok(opt, `缺少选项 ${id}：${JSON.stringify(all.map((o) => o.value))}`);
  assert.equal(opt!.disabled, false, `${id} 仍被禁用，文案：${opt!.text}`);
}

test('A-E01 合成列表：6 个选项全部可选，无「仅支持 16:9」文案', async () => {
  const all = await options();
  assert.equal(all.length, 6, `选项数 ${all.length}：${JSON.stringify(all.map((o) => o.value))}`);
  for (const opt of all) {
    assert.equal(opt.disabled, false, `${opt.value} 仍被禁用：${opt.text}`);
    assert.doesNotMatch(opt.text, /仅支持 16:9/, `${opt.value} 仍带旧门禁文案`);
  }
});

test('A-E02 默认合成：非 Scene- 优先，选中 Nav-Main-16x9', async () => {
  const value = await e.page.inputValue('[data-testid=composition-select]');
  assert.equal(value, MAIN.id, `默认合成是 ${value}，声明在最前的 Scene-Nav-Intro 不得被选中`);
});

test('A-E03 切换 9:16 / 1:1 / 21:9 / 4:3：帧归零、舞台比例与标记文本正确', async () => {
  const cases: Array<{id: string; w: number; h: number; marker: RegExp}> = [
    {id: 'Nav-Portrait-9x16', w: 1080, h: 1920, marker: /PORTRAIT-NAV/},
    {id: 'Nav-Square-1x1', w: 1000, h: 1000, marker: /SQUARE-NAV/},
    {id: 'Nav-Ultra-21x9', w: 2560, h: 1080, marker: /ULTRA-NAV/},
    {id: 'Nav-Classic-4x3', w: 1440, h: 1080, marker: /CLASSIC-NAV/},
  ];
  for (const c of cases) {
    await assertOptionEnabled(c.id);
    await selectComposition(e.page, c.id);
    assert.equal(await e.page.inputValue('[data-testid=composition-select]'), c.id);
    assert.equal(await currentFrame(e.page), 0, `${c.id} 切换后帧未归零`);

    const stage = await e.stage();
    const ratio = stage.width / stage.height;
    const expected = c.w / c.h;
    assert.ok(
      Math.abs(ratio - expected) < 0.02,
      `${c.id} 舞台比例 ${ratio.toFixed(3)} 与 ${expected.toFixed(3)} 偏差过大`,
    );

    const text = await e.page.evaluate(() => document.body.innerText);
    assert.match(text, c.marker, `${c.id} 画面未渲染出标记文本`);
  }
});

test('A-E04 1000×700 下 21:9 不挤出右侧面板、无横向滚动', async () => {
  await e.page.setViewportSize({width: 1000, height: 700});
  await e.page.waitForTimeout(600);
  await assertOptionEnabled('Nav-Ultra-21x9');
  await selectComposition(e.page, 'Nav-Ultra-21x9');

  const panel = await e.page.locator('[data-testid=notes-panel]').boundingBox();
  assert.ok(panel, '意见面板不可见');
  assert.ok(
    panel!.x + panel!.width <= 1000 + 1,
    `意见面板被挤出视口：右边界 ${panel!.x + panel!.width} > 1000`,
  );

  const overflow = await e.page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return {scrollWidth: el.scrollWidth, clientWidth: el.clientWidth};
  });
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 1,
    `出现横向滚动：scrollWidth ${overflow.scrollWidth} > clientWidth ${overflow.clientWidth}`,
  );

  await e.page.setViewportSize({width: 1440, height: 900});
  await e.page.waitForTimeout(400);
});

test('A-E05 9:16 下点选中心圆并保存，落盘 compositionId 与 bbox 正确', async () => {
  await assertOptionEnabled('Nav-Portrait-9x16');
  await selectComposition(e.page, 'Nav-Portrait-9x16');

  await enablePicking(e.page);
  await clickAt(e, CENTER['Nav-Portrait-9x16'].x, CENTER['Nav-Portrait-9x16'].y);
  await e.page.fill('[data-testid=note-text]', '竖屏中心圆');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(800);

  const note = readNotes(e.reviewDir).find((n) => n.text === '竖屏中心圆');
  assert.ok(note, '意见未落盘');
  assert.equal(note.compositionId, 'Nav-Portrait-9x16');
  assert.ok(note.fingerprint, '应选中元素而非整帧');
  const bbox = note.fingerprint.bbox;
  assert.ok(bbox.x >= 0 && bbox.y >= 0, `bbox 越界：${JSON.stringify(bbox)}`);
  assert.ok(
    bbox.x + bbox.width <= 1080 + 1 && bbox.y + bbox.height <= 1920 + 1,
    `bbox 超出 1080×1920：${JSON.stringify(bbox)}`,
  );
});

test('A-E06 不同画幅意见按 compositionId 隔离，互不串扰', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  await e.page.fill('[data-testid=note-text]', '竖屏意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(700);

  await selectComposition(e.page, 'Nav-Square-1x1');
  await e.page.fill('[data-testid=note-text]', '方图意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(700);

  const notes = readNotes(e.reviewDir);
  assert.equal(notes.filter((n) => n.compositionId === 'Nav-Portrait-9x16').length, 1);
  assert.equal(notes.filter((n) => n.compositionId === 'Nav-Square-1x1').length, 1);

  await selectComposition(e.page, 'Nav-Portrait-9x16');
  const visible = await e.page.locator('[data-testid=note-item]').count();
  assert.equal(visible, 1, `切回 9:16 应只看到自己的 1 条，实际 ${visible}`);
  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(panel, /竖屏意见/);
  assert.doesNotMatch(panel, /方图意见/);
});

test('A-E08 低缩放（1000×700）下点标题词间隙仍命中 text', async () => {
  await e.page.setViewportSize({width: 1000, height: 700});
  await e.page.waitForTimeout(600);
  await enablePicking(e.page);
  await clickAt(e, AT.titleGap.x, AT.titleGap.y);
  await e.page.fill('[data-testid=note-text]', '词间隙低缩放');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(800);

  const note = readNotes(e.reviewDir).find((n) => n.text === '词间隙低缩放');
  assert.ok(note, '意见未落盘');
  assert.ok(note.fingerprint, '词间隙应命中文本元素，实际为整帧');
  assert.equal(note.fingerprint.tagName, 'text', `命中 ${note.fingerprint.tagName}`);

  await e.page.setViewportSize({width: 1440, height: 900});
  await e.page.waitForTimeout(400);
});

test('A-E09 容差按缩放比校正：未校正容差内的远处点不得命中 text', async () => {
  await e.page.setViewportSize({width: 1900, height: 1100});
  await e.page.waitForTimeout(800);

  // 从真实 DOM 取三个量：标题文字节点的屏幕矩形、未缩放字号、舞台缩放比。
  // 契约 §3.5：pad = 0.35 × 字号 × 缩放比；基线实现用 0.35 × 字号（屏幕像素常量）。
  // 取两者中点作为探针距离：基线会命中，校正后不命中。
  const geo = await e.page.evaluate(() => {
    const stage = document.querySelector('[data-composition-width]') as HTMLElement | null;
    if (!stage) return null;
    const textEl = stage.querySelector('text');
    if (!textEl) return null;
    const node = textEl.firstChild;
    if (!node) return null;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    const fontSize = Number.parseFloat(getComputedStyle(textEl).fontSize || '0');
    const compWidth = Number(stage.getAttribute('data-composition-width'));
    const scale = stage.getBoundingClientRect().width / compWidth;
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      fontSize,
      scale,
    };
  });
  assert.ok(geo, '找不到标题 text 的文字矩形');
  assert.ok(geo!.fontSize > 0 && geo!.scale > 0, `字号/缩放比异常：${JSON.stringify(geo)}`);

  const baselinePad = 0.35 * geo!.fontSize; // 未校正（屏幕像素常量）
  const correctedPad = 0.35 * geo!.fontSize * geo!.scale; // 契约要求
  assert.ok(
    baselinePad > correctedPad + 5,
    `缩放比 ${geo!.scale.toFixed(3)} 下两种容差差距过小（${baselinePad.toFixed(1)} vs ${correctedPad.toFixed(1)}），用例失去区分力`,
  );
  const probeDistance = (baselinePad + correctedPad) / 2;

  await enablePicking(e.page);
  const x = (geo!.left + geo!.right) / 2;
  const y = geo!.top - probeDistance;
  await e.page.mouse.move(x, y);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(x, y);
  await e.page.waitForTimeout(250);

  await e.page.fill('[data-testid=note-text]', '远处空白');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(800);
  const note = readNotes(e.reviewDir).find((n) => n.text === '远处空白');
  assert.ok(note, '意见未落盘');
  assert.ok(
    !note.fingerprint || note.fingerprint.tagName !== 'text',
    `距文字顶部 ${probeDistance.toFixed(1)}px（校正容差 ${correctedPad.toFixed(1)}px）仍误命中 text`,
  );

  await e.page.setViewportSize({width: 1440, height: 900});
  await e.page.waitForTimeout(400);
});

test('A-E10 极小元素选中框：渲染 ≥ 8px 且 data-min-clamped=true，落盘 bbox 仍为 4', async () => {
  await assertOptionEnabled('Nav-Ultra-21x9');
  await selectComposition(e.page, 'Nav-Ultra-21x9');
  await enablePicking(e.page);

  // 4×4 元素在合成坐标 (200,200)，中心 (202,202)
  await clickAt(e, 202, 202);
  const selected = e.page.locator('.pick-selected');
  await selected.waitFor({state: 'visible', timeout: 5000});
  const box = await selected.boundingBox();
  assert.ok(box, '选中框不可见');
  assert.ok(box!.width >= 8 - 0.5, `选中框宽 ${box!.width} < 8px`);
  assert.ok(box!.height >= 8 - 0.5, `选中框高 ${box!.height} < 8px`);
  assert.equal(
    await selected.getAttribute('data-min-clamped'),
    'true',
    '极小元素的选中框应标记 data-min-clamped',
  );

  await e.page.fill('[data-testid=note-text]', '极小元素');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(800);
  const note = readNotes(e.reviewDir).find((n) => n.text === '极小元素');
  assert.ok(note?.fingerprint, '极小元素未落盘指纹');
  assert.ok(
    note.fingerprint.bbox.width <= 4 + 0.5 && note.fingerprint.bbox.height <= 4 + 0.5,
    `落盘 bbox 被最小框污染：${JSON.stringify(note.fingerprint.bbox)}`,
  );
});

test('A-E11 切合成重置交互态：点选关闭、无选中意见', async () => {
  await e.page.fill('[data-testid=note-text]', '待重置意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(700);
  await e.page.locator('[data-testid=note-item]').first().click();
  await enablePicking(e.page);
  assert.equal(await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'), 'true');
  assert.ok((await e.page.locator('.note--active').count()) > 0, '前置：应有选中意见');

  await selectComposition(e.page, 'Nav-Square-1x1');
  assert.equal(
    await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'),
    'false',
    '切合成后点选模式应关闭',
  );
  assert.equal(await e.page.locator('.note--active').count(), 0, '切合成后不应残留选中意见');
});

test('A-E12 全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
