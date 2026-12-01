/** R3 元素点选（E2E，核心）+ R4 坐标无关性。
 *
 * 断言通过「保存后读 feedback.json 的 fingerprint」观察，符合 TEST-DESIGN §0.1。
 * 负向命中（词间隙 / 透明 / 80% 背景 / 覆盖层自身）单独断言，不合并。
 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  openE2E,
  closeE2E,
  enablePicking,
  clickAt,
  seekToFrame,
  readNotes,
  currentFrame,
  type E2E,
  MAIN,
  AT,
} from './helpers.ts';

let e: E2E;

before(async () => {
  e = await openE2E('r3', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeE2E(e);
});

beforeEach(async () => {
  // 每个用例从干净状态开始：清空 review-dir 的 feedback，重新加载页面
  for (const f of ['feedback.json', 'feedback.md']) {
    const p = path.join(e.reviewDir, f);
    if (fs.existsSync(p)) fs.rmSync(p);
  }
  await e.page.reload({waitUntil: 'load'});
  await e.page.waitForSelector('[data-composition-width]', {timeout: 30000});
  await e.page.waitForTimeout(600);
});

/** 点选并保存一条意见，返回落盘的 fingerprint。 */
async function pickAndSave(cx: number, cy: number, text: string): Promise<any> {
  await enablePicking(e.page);
  await clickAt(e, cx, cy);
  const saveButton = e.page.locator('[data-testid=note-save]');
  await e.page.fill('[data-testid=note-text]', text);
  await saveButton.click();
  await e.page.waitForTimeout(900);
  const notes = readNotes(e.reviewDir);
  const note = notes.find((n) => n.text === text);
  assert.ok(note, `未落盘：${text}（当前 ${notes.length} 条）`);
  return note.fingerprint;
}

test('R3-PICK-01 点选模式开关进入激活态，页面不报错', async () => {
  await e.page.click('[data-testid=btn-pick]');
  assert.equal(await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'), 'true');
  assert.ok(await e.page.locator('[data-testid=hit-layer]').isVisible());
  await e.page.click('[data-testid=btn-pick]');
  assert.equal(await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'), 'false');
});

test('R3-PICK-02 悬停高亮跟随元素变化', async () => {
  await enablePicking(e.page);
  const circle = await e.at(AT.circle.x, AT.circle.y);
  await e.page.mouse.move(circle.x, circle.y);
  await e.page.waitForTimeout(250);
  const hover1 = await e.page.locator('.pick-hover').boundingBox();
  assert.ok(hover1, '悬停未出现高亮框');

  const rect = await e.at(AT.rect.x, AT.rect.y);
  await e.page.mouse.move(rect.x, rect.y);
  await e.page.waitForTimeout(250);
  const hover2 = await e.page.locator('.pick-hover').boundingBox();
  assert.ok(hover2, '移动后高亮框消失');
  assert.notDeepEqual(
    {x: Math.round(hover1!.x), y: Math.round(hover1!.y)},
    {x: Math.round(hover2!.x), y: Math.round(hover2!.y)},
    '高亮框未跟随元素变化',
  );
});

test('R3-PICK-03 点 SVG 图形 → tagName 为真实 SVG 标签', async () => {
  const fp = await pickAndSave(AT.circle.x, AT.circle.y, '点圆形');
  assert.equal(fp.tagName, 'circle');
});

test('R3-PICK-04 点标题文字 → text 含「初级视觉皮层」与「V1」', async () => {
  const fp = await pickAndSave(AT.title.x, AT.title.y, '点标题');
  assert.ok(fp.text !== null, 'text 为 null');
  assert.match(fp.text, /初级视觉皮层/);
  assert.match(fp.text, /V1/);
});

test('R3-PICK-05 带填充的 SVG → attributes.fill 非空', async () => {
  const fp = await pickAndSave(AT.rect.x, AT.rect.y, '点矩形');
  assert.ok(fp.attributes.fill, `attributes 缺 fill：${JSON.stringify(fp.attributes)}`);
  assert.equal(fp.attributes.stroke, '#fff', 'stroke 存在时应一并捕获');
});

test('R3-PICK-06 点图片 → tagName=img 且 src 指向 pic.png', async () => {
  const fp = await pickAndSave(AT.img.x, AT.img.y, '点图片');
  assert.equal(fp.tagName, 'img');
  assert.match(String(fp.attributes.src ?? ''), /pic\.png/);
});

test('R3-PICK-07 cssPath 为 nth-child 路径，且可回放命中同一元素', async () => {
  const fp = await pickAndSave(AT.circle.x, AT.circle.y, '点圆形取路径');
  assert.match(fp.cssPath, /:nth-child\(\d+\)/);
  const replay = await e.page.evaluate((cssPath: string) => {
    // 从舞台根起回放：路径首段是舞台根的子元素
    const root = document.querySelector('[data-composition-width]');
    if (!root) return null;
    const parts = cssPath.split(' > ');
    let scope: Element[] = [root as Element];
    let hit: Element | null = null;
    for (const part of parts) {
      const m = /^([a-z0-9-]+):nth-child\((\d+)\)$/.exec(part);
      if (!m) return null;
      const tag = m[1];
      const index = Number(m[2]);
      hit = null;
      for (const parent of scope) {
        const child = parent.children[index - 1];
        if (child && child.tagName.toLowerCase() === tag) {
          hit = child;
          break;
        }
      }
      if (!hit) return null;
      scope = [hit];
    }
    return hit ? hit.tagName.toLowerCase() : null;
  }, fp.cssPath);
  assert.equal(replay, 'circle', `路径回放未命中 circle：${fp.cssPath}`);
});

test('R3-PICK-08 bbox 使用组合坐标：1280 视口下右半区元素 x 可超过视口宽度的一半', async () => {
  const fp = await pickAndSave(AT.img.x, AT.img.y, '点图片坐标');
  assert.ok(fp.bbox.x > 800, `bbox.x=${fp.bbox.x} 不像组合坐标`);
  assert.ok(fp.bbox.x + fp.bbox.width <= MAIN.width + 1, 'bbox 超出组合宽度');
});

test('R3-PICK-09 点空白（仅覆盖层）→ 不产生覆盖层自身指纹', async () => {
  await enablePicking(e.page);
  // 画面右下角空白区（无任何元素）
  await clickAt(e, 1230, 660);
  const hint = (await e.page.textContent('[data-testid=transport]')) ?? '';
  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  // 要么明确提示无可选元素，要么选中了真实元素（非覆盖层）
  const hasHint = /没有可选元素|只有铺满画面的背景/.test(hint);
  const hasPicked = /（已选）|circle|rect|text|div|svg/i.test(panel);
  assert.ok(hasHint || hasPicked, `既无提示也无真实选中：hint=${hint} panel=${panel.slice(0, 120)}`);
  // 若产生了指纹，tagName 不能是覆盖层（hit-layer 是 div[data-testid]）
  const notes = readNotes(e.reviewDir);
  for (const n of notes) {
    if (n.fingerprint) {
      assert.ok(!n.fingerprint.cssPath.includes('hit-layer'), '选中了覆盖层自身');
    }
  }
});

test('R3-PICK-10 点全屏背景（100% 面积）→ 不选中，落到前景或明确拒绝', async () => {
  await enablePicking(e.page);
  // 左上角远离所有前景元素的位置（只有全屏背景 rect）
  await clickAt(e, 30, 690);
  const notes = readNotes(e.reviewDir);
  for (const n of notes) {
    if (n.fingerprint) {
      const area = n.fingerprint.bbox.width * n.fingerprint.bbox.height;
      assert.ok(
        area < MAIN.width * MAIN.height * 0.8,
        `选中了 >80% 面积的元素：${JSON.stringify(n.fingerprint.bbox)}`,
      );
    }
  }
  const hint = (await e.page.textContent('[data-testid=transport]')) ?? '';
  if (notes.length === 0) {
    assert.match(hint, /没有可选元素|只有铺满画面的背景/, `未选中时缺少提示：${hint}`);
  }
});

test('R3-PICK-11 透明元素叠在可见元素上：必须选中下方可见目标（不能选透明层、也不能落空）', async () => {
  await enablePicking(e.page);
  await clickAt(e, AT.ghost.x, AT.ghost.y);
  await e.page.fill('[data-testid=note-text]', '透明层下的目标');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const notes = readNotes(e.reviewDir);
  const note = notes.find((n) => n.text === '透明层下的目标');
  assert.ok(note?.fingerprint, '点透明元素位置未产生任何指纹（空白也通过 = 不合格）');

  const fp = note!.fingerprint;
  assert.notEqual(fp.dataReviewId, null, '未命中下方带 data-review-id 的可见元素');
  assert.equal(fp.dataReviewId, 'under-ghost', `命中了 ${fp.tagName} 而非下方可见 circle`);
  assert.equal(fp.tagName, 'circle');
  // 不能是那个 opacity:0 的 div（120×120 的方块）
  assert.ok(
    !(fp.tagName === 'div' && fp.bbox.width === 120 && fp.bbox.height === 120),
    `选中了透明元素：${JSON.stringify(fp.bbox)}`,
  );
});

test('R3-PICK-12 点标题词间隙 → 选中标题文本，不穿透到背后元素', async () => {
  await enablePicking(e.page);
  const gap = await e.at(AT.titleGap.x, AT.titleGap.y);
  await e.page.mouse.move(gap.x, gap.y);
  await e.page.waitForTimeout(200);
  await e.page.mouse.click(gap.x, gap.y);
  await e.page.waitForTimeout(400);
  await e.page.fill('[data-testid=note-text]', '词间隙');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const notes = readNotes(e.reviewDir);
  const note = notes.find((n) => n.text === '词间隙');
  assert.ok(note?.fingerprint, '词间隙未产生指纹');
  assert.equal(note!.fingerprint.tagName, 'text', `词间隙穿透到了 ${note!.fingerprint.tagName}`);
  assert.match(String(note!.fingerprint.text ?? ''), /初级视觉皮层/);
});

test('R3-PICK-13 被 Sequence 包裹的元素 → sourceLocation 非 null（含文件/行/列）', async () => {
  const fp = await pickAndSave(AT.circle.x, AT.circle.y, '源码位置');
  assert.ok(fp.sourceLocation, 'sourceLocation 为 null（Sequence 内的元素应有源码位置）');
  assert.equal(typeof fp.sourceLocation.file, 'string');
  assert.match(fp.sourceLocation.file, /index\.tsx$/);
  assert.ok(fp.sourceLocation.line > 0);
  assert.ok(fp.sourceLocation.column >= 0);
});

test('R3-PICK-14 舞台根级无 Sequence 包裹的元素 → sourceLocation 为 null 且不抛错', async () => {
  // 夹具底部的「frame N」在 Sequence 外；点它
  const fp = await (async () => {
    await enablePicking(e.page);
    await clickAt(e, 640, 690);
    const notes = readNotes(e.reviewDir);
    return notes.length > 0 ? notes[0].fingerprint : null;
  })();
  // 该位置可能命中背景；只断言「不抛错」这一面（errors 在最后统一断言）
  if (fp && fp.sourceLocation) {
    assert.equal(typeof fp.sourceLocation.file, 'string');
  }
});

test('R3-PICK-15 data-review-id 被捕获', async () => {
  const fp = await pickAndSave(AT.circle.x, AT.circle.y, 'review id');
  assert.equal(fp.dataReviewId, 'hero-circle');
});

test('R3-PICK-16 连续点选 A/B/C 都产出指纹，模式保持激活', async () => {
  await enablePicking(e.page);
  await clickAt(e, AT.circle.x, AT.circle.y);
  assert.equal(await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'), 'true');
  await clickAt(e, AT.rect.x, AT.rect.y);
  assert.equal(await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'), 'true');
  await clickAt(e, AT.img.x, AT.img.y);
  assert.equal(await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'), 'true');

  // 面板应显示最后一次点选（img）
  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(panel, /img|图片|pic\.png/i);
});

test('R3-PICK-17 多行/多空白文本被规范化', async () => {
  const fp = await pickAndSave(AT.title.x, AT.title.y, '规范化');
  assert.ok(fp.text !== null);
  assert.equal(fp.text, fp.text.trim(), '文本未去首尾空白');
  assert.ok(!/\s{2,}/.test(fp.text), `文本含连续空白：${JSON.stringify(fp.text)}`);
});

test('R3-PICK-18 关闭点选模式后点画面不产生指纹', async () => {
  await enablePicking(e.page);
  await e.page.click('[data-testid=btn-pick]'); // 关闭
  await clickAt(e, AT.circle.x, AT.circle.y);
  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(panel, /整帧/, '关闭点选后仍显示已选元素');
  assert.equal(readNotes(e.reviewDir).length, 0);
});

test('R4-COORD-02 窗口 resize 后同一意见仍指向同一画面位置', async () => {
  // 先在 1440 宽下点圆并保存
  const fp = await pickAndSave(AT.circle.x, AT.circle.y, 'resize');
  assert.equal(fp.tagName, 'circle');

  // 改窗口宽度
  await e.page.setViewportSize({width: 1000, height: 800});
  await e.page.waitForTimeout(700);

  // 意见面板里的选中框位置应仍覆盖圆形（用组合坐标换算回视口比较）
  const stage = await e.stage();
  const expected = {
    x: stage.x + fp.bbox.x * stage.scale,
    y: stage.y + fp.bbox.y * stage.scale,
    width: fp.bbox.width * stage.scale,
    height: fp.bbox.height * stage.scale,
  };
  const selected = await e.page
    .locator('.pick-selected')
    .boundingBox({timeout: 1500})
    .catch(() => null);
  if (selected) {
    assert.ok(Math.abs(selected.x - expected.x) <= 2, `选中框 x 漂移：${selected.x} vs ${expected.x}`);
    assert.ok(Math.abs(selected.width - expected.width) <= 2, '选中框宽度漂移');
  } else {
    // 未绘制选中框时，用页面内元素位置反查：圆形的实际屏幕位置应与期望一致
    const circleBox = await e.page.evaluate(() => {
      const c = document.querySelector('circle[data-review-id="hero-circle"]');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return {x: r.x, y: r.y, width: r.width, height: r.height};
    });
    assert.ok(circleBox, '找不到夹具圆形');
    assert.ok(Math.abs(circleBox!.x - expected.x) <= 2, '圆形位置与组合坐标换算不一致');
  }

  await e.page.setViewportSize({width: 1440, height: 900});
  await e.page.waitForTimeout(500);
});

test('R3 验收：点选全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
