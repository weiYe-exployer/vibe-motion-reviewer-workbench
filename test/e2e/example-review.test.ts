/** 示例项目 `examples/review-animation`（ReviewDemo-16x9 / ReviewDemo-3x4）的端到端验收。
 *
 * 与 `render/pick/notes` 三个夹具用例的区别：
 * - 这里**用真实 CLI**（`bin/vibe-review.mjs`）打开仓库内的示例项目，走用户实际路径；
 * - v0.4.0（R11-SEQ-05）：不再复制/改写 `timeline.json`；序列树直接来自被审工程的
 *   两个 `<Sequence>`（`Act1-深海浮游` [0,90)、`Act2-机械剖面` [90,390)）；
 * - 断言两幕的半开区间、锚定边界 89/90、两幕各自随帧变化、跨幕跳转、
 *   稳定元素点选与源码定位、两幕意见落盘重载。
 * - v0.5.0 起 `ReviewDemo-3x4`（1080×1440 竖屏）作为第二个合成存在；默认仍选 16:9。
 *
 * 结构键断言用**后缀匹配**：示例组件根是 `<AbsoluteFill>`，Remotion 会把它注册成
 * 隐式序列，结构键形如 `<AbsoluteFill>#0/Act1-深海浮游#0`（锚点兼容保留父链）。
 * 但这类透明包装壳默认被压平，**不出现在大纲里**；断言 `^seq:.*Act1-深海浮游#0$`
 * 既锁定「锚到哪一段」，又不把隐式父链写死。
 *
 * 不访问 how-we-see，不使用其资源或依赖。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  openE2EProject,
  readNotes,
  enablePicking,
  clickAt,
  currentFrame,
  type CliE2E,
} from './helpers.ts';
import {userHome, uniqueDir} from '../support/fixtures.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const EXAMPLE = path.join(REPO, 'examples/review-animation');

const COMP = 'ReviewDemo-16x9';
/** 示例规格（examples/review-animation/README.md §1、timeline.json）：
 *  第一幕 [0, 90)，第二幕 [90, 390)，共 390 帧 @30fps。 */
const ACT1_FRAMES = 90;
const TOTAL = 390;

/** 示例 README §6 给出的稳定目标（合成坐标）。 */
const AT = {
  act1Beacon: {x: 1520, y: 330},
  act1Title: {x: 420, y: 160},
  act2Gear: {x: 760, y: 540},
  act2Caption: {x: 1470, y: 935},
};

let e: CliE2E;
const shotsDir = path.join(userHome(), 'tmp', 'review-animation-shots');

before(async () => {
  fs.mkdirSync(shotsDir, {recursive: true});
  e = await openE2EProject({
    projectDir: EXAMPLE,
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

/** 精确跳到某帧：**真实鼠标点击**轨道（不派发合成事件）。
 *
 * 之所以坚持真实输入：合成 `PointerEvent` 会绕过命中测试，
 * 正好掩盖「意见刻度挡住轨道」这类缺陷。这里用 `page.mouse.click`，
 * 若点击落在刻度上会跳到刻度帧而不是目标帧，残差会体现在断言里。
 *
 * 跳帧后的残差用聚焦轨道 + 方向键收敛（一次一帧）。
 */
async function clickTrackRatio(ratio: number): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '时间轴轨道不可见');
  const clamped = Math.min(0.999, Math.max(0, ratio));
  await e.page.mouse.click(box.x + box.width * clamped, box.y + box.height / 2);
  await e.page.waitForTimeout(150);
}

/** 断言松开鼠标后普通移动不再改帧（拖拽态必须结束）。 */
async function assertNotDragging(): Promise<void> {
  const before = await currentFrame(e);
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box);
  await e.page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, {steps: 4});
  await e.page.waitForTimeout(120);
  await e.page.mouse.move(20, 20, {steps: 4});
  await e.page.waitForTimeout(120);
  const after = await currentFrame(e);
  assert.equal(after, before, `松开后鼠标移动仍在跳帧：${before} → ${after}`);
}

async function gotoFrame(target: number): Promise<number> {
  await clickTrackRatio(target / (TOTAL - 1));
  let current = await currentFrame(e);
  if (current !== target) {
    // 残差用键盘收敛：聚焦轨道后一次一帧，避免全局快捷键与滑块重复响应
    await e.page.locator('[data-testid=timeline-track]').focus();
    for (let i = 0; i < 400 && current !== target; i++) {
      const key = current < target ? 'ArrowRight' : 'ArrowLeft';
      await e.page.keyboard.press(key);
      await e.page.waitForTimeout(40);
      const next = await currentFrame(e);
      if (next === current) {
        await e.page.locator('[data-testid=timeline-track]').focus();
        continue;
      }
      current = next;
    }
  }
  assert.equal(current, target, `未能跳到帧 ${target}（停在 ${current}）`);
  await assertNotDragging();
  return current;
}

/** 舞台截图并返回 sha256（用于判断画面是否变化）。 */
async function stageHash(): Promise<string> {
  const buffer = await e.page.locator('[data-composition-width]').screenshot();
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function saveNote(text: string): Promise<void> {
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);
}

// ---------------------------------------------------------------- 规格

test('示例：合成规格为 ReviewDemo-16x9 / 1920×1080 / 30fps / 390 帧，另有 ReviewDemo-3x4', async () => {
  const options = await e.page.$$eval('[data-testid=composition-select] option', (nodes) =>
    nodes.map((n) => ({value: (n as HTMLOptionElement).value, text: n.textContent ?? ''})),
  );
  // 默认选中仍是 16:9 主合成（非 `Scene-` 且 `-16x9` 后缀优先）。
  assert.deepEqual(options.map((o) => o.value), [COMP, 'ReviewDemo-3x4']);
  assert.match(options[0].text, /1920×1080/);
  assert.match(options[0].text, /390f/);
  const portrait = options.find((o) => o.value === 'ReviewDemo-3x4');
  assert.ok(portrait, '缺 ReviewDemo-3x4 合成');
  assert.match(portrait!.text, /1080×1440/);
  assert.match(portrait!.text, /300f/);
  assert.equal(await e.page.inputValue('[data-testid=composition-select]'), COMP);

  const topbar = (await e.page.textContent('.topbar__readout')) ?? '';
  assert.match(topbar, /30fps/);
  assert.match(topbar, /\/ 390/);

  const stage = await e.stage();
  assert.ok(Math.abs(stage.width / stage.height - 16 / 9) < 0.02, '舞台不是 16:9');
});

test('示例：左侧序列大纲不含 <AbsoluteFill>，只展示两幕真实分镜', async () => {
  await e.page.click('[data-testid=nav-tab-outline]');
  await e.page.waitForTimeout(300);
  const labels = await e.page.$$eval('[data-testid=outline-sequence] .outline__label', (nodes) =>
    nodes.map((n) => (n.textContent ?? '').trim()),
  );
  assert.ok(labels.includes('Act1-深海浮游'), `大纲缺第一幕：${JSON.stringify(labels)}`);
  assert.ok(labels.includes('Act2-机械剖面'), `大纲缺第二幕：${JSON.stringify(labels)}`);
  assert.ok(
    !labels.includes('<AbsoluteFill>'),
    `透明包装壳不得进入大纲：${JSON.stringify(labels)}`,
  );
  assert.deepEqual(labels.sort(), ['Act1-深海浮游', 'Act2-机械剖面'].sort());

  // 结构键保留包装壳父链（锚点兼容），但展示层级已压平到 0。
  const rows = await e.page.$$eval('[data-testid=outline-sequence]', (nodes) =>
    nodes.map((n) => ({
      key: n.getAttribute('data-sequence-key') ?? '',
      depth: n.getAttribute('data-depth') ?? '',
    })),
  );
  const act1 = rows.find((r) => r.key.endsWith('Act1-深海浮游#0'));
  assert.ok(act1, `缺第一幕序列行：${JSON.stringify(rows)}`);
  assert.equal(act1!.depth, '0', '压平后两幕都在顶层');
});

test('示例：切到 ReviewDemo-3x4（1080×1440）后舞台 3:4、大纲为竖屏分镜且可点选', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'ReviewDemo-3x4');
  await e.page.waitForTimeout(1200);
  // 等待序列扫描结束（遮罩出现窗口可短于等待，出现后才等它消失）。
  const scanning = await e.page
    .waitForSelector('[data-testid=sequence-scan]', {timeout: 1500})
    .then(() => true)
    .catch(() => false);
  if (scanning) {
    await e.page.waitForSelector('[data-testid=sequence-scan]', {state: 'detached', timeout: 30000});
  }

  const topbar = (await e.page.textContent('.topbar__readout')) ?? '';
  assert.match(topbar, /\/ 300/, `3:4 合成应为 300 帧：${topbar}`);
  const stage = await e.stage();
  assert.ok(Math.abs(stage.width / stage.height - 1080 / 1440) < 0.02, '舞台不是 3:4');
  assert.equal(await e.page.getAttribute('[data-composition-width]', 'data-composition-width'), '1080');

  await e.page.click('[data-testid=nav-tab-outline]');
  await e.page.waitForTimeout(300);
  const labels = await e.page.$$eval('[data-testid=outline-sequence] .outline__label', (nodes) =>
    nodes.map((n) => (n.textContent ?? '').trim()),
  );
  for (const name of ['3x4-开场标题', '3x4-核心指标', '3x4-收束']) {
    assert.ok(labels.includes(name), `3:4 大纲缺 ${name}：${JSON.stringify(labels)}`);
  }
  assert.ok(!labels.includes('<AbsoluteFill>'), `透明包装壳不得进入大纲：${JSON.stringify(labels)}`);

  // 点选第一幕：跳到其起帧 0（点序列行会暂停播放）。
  const act1Row = e.page
    .locator('[data-testid=outline-sequence]')
    .filter({has: e.page.locator('.outline__label', {hasText: /^3x4-开场标题$/})});
  assert.equal(await act1Row.count(), 1, '3:4 大纲缺第一幕行');
  await act1Row.click();
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e), 0, '点 3:4 第一幕应跳到起帧 0');

  // 切回 16:9，避免影响后续用例的默认合成假设（并等序列重新扫描完成）。
  await e.page.selectOption('[data-testid=composition-select]', COMP);
  await e.page.waitForTimeout(1200);
  const rescanning = await e.page
    .waitForSelector('[data-testid=sequence-scan]', {timeout: 1500})
    .then(() => true)
    .catch(() => false);
  if (rescanning) {
    await e.page.waitForSelector('[data-testid=sequence-scan]', {state: 'detached', timeout: 30000});
  }
  await e.page.waitForTimeout(500);
});

test('示例：底部两条序列块为 Act1-深海浮游 90 帧、Act2-机械剖面 300 帧', async () => {
  const blocks = await e.page.$$eval('[data-testid=timeline-sequence]', (nodes) =>
    nodes.map((n) => ({
      key: n.getAttribute('data-sequence-key') ?? '',
      title: n.getAttribute('title') ?? '',
      style: n.getAttribute('style') ?? '',
    })),
  );
  const act1 = blocks.find((b) => b.key.endsWith('Act1-深海浮游#0'));
  const act2 = blocks.find((b) => b.key.endsWith('Act2-机械剖面#0'));
  assert.ok(act1, `缺 Act1-深海浮游 序列块：${JSON.stringify(blocks.map((b) => b.key))}`);
  assert.ok(act2, `缺 Act2-机械剖面 序列块：${JSON.stringify(blocks.map((b) => b.key))}`);

  // 序列块按帧比例定位：Act1 从 0% 起，Act2 从 90/390 ≈ 23.08% 起。
  const leftOf = (style: string) => Number(/left:\s*([\d.]+)%/.exec(style)?.[1] ?? NaN);
  assert.equal(leftOf(act1!.style), 0);
  assert.ok(
    Math.abs(leftOf(act2!.style) - (ACT1_FRAMES / TOTAL) * 100) < 0.5,
    `Act2 起点应在 ${((ACT1_FRAMES / TOTAL) * 100).toFixed(2)}%，实际 ${act2!.style}`,
  );
  // 旧镜头色带退役
  assert.equal(await e.page.locator('.timeline__shot').count(), 0);
});

// ---------------------------------------------------------------- 每一幕确实随帧变化

test('示例：第一幕随帧变化（帧 20 与 60 画面不同）', async () => {
  assert.equal(await gotoFrame(20), 20);
  const a = await stageHash();
  assert.equal(await gotoFrame(60), 60);
  const b = await stageHash();
  assert.notEqual(a, b, '第一幕帧 20 与 60 画面完全相同，说明没有随帧变化');
});

test('示例：第二幕随帧变化（帧 120 与 180 画面不同）', async () => {
  assert.equal(await gotoFrame(120), 120);
  const a = await stageHash();
  assert.equal(await gotoFrame(180), 180);
  const b = await stageHash();
  assert.notEqual(a, b, '第二幕帧 120 与 180 画面完全相同');
});

test('示例：两幕观感不同（帧 45 vs 帧 240）', async () => {
  assert.equal(await gotoFrame(45), 45);
  const act1 = await stageHash();
  assert.equal(await gotoFrame(240), 240);
  const act2 = await stageHash();
  assert.notEqual(act1, act2, '两幕画面相同，无法确认换幕');
});

// ---------------------------------------------------------------- 播放与跨幕跳转

test('示例：播放时帧号递增，跨过幕边界后仍在播放', async () => {
  assert.equal(await gotoFrame(80), 80);
  await e.page.click('[data-testid=btn-play]');
  await e.page.waitForTimeout(900);
  const during = await currentFrame(e);
  await e.page.waitForTimeout(900);
  const later = await currentFrame(e);
  await e.page.click('[data-testid=btn-play]');
  assert.ok(during > 80, `播放未推进：${during}`);
  assert.ok(later > during, `播放未持续递增：${during} → ${later}`);
});

test('示例：跨幕跳转（60 → 240 → 60）帧号与画面都对得上', async () => {
  assert.equal(await gotoFrame(60), 60);
  const act1 = await stageHash();
  assert.equal(await gotoFrame(240), 240);
  const act2 = await stageHash();
  assert.notEqual(act1, act2);

  assert.equal(await gotoFrame(60), 60);
  const back = await stageHash();
  assert.equal(back, act1, '跳回第一幕的同一帧，画面应与之前一致');
});

// ---------------------------------------------------------------- 锚定边界

test('示例：锚定边界 89 属于 Act1、90 属于 Act2（半开区间，原生锚点）', async () => {
  const lastAct1 = ACT1_FRAMES - 1; // 89
  const firstAct2 = ACT1_FRAMES; // 90

  assert.equal(await gotoFrame(lastAct1), lastAct1);
  await saveNote(`边界 ${lastAct1}`);
  assert.equal(await gotoFrame(firstAct2), firstAct2);
  await saveNote(`边界 ${firstAct2}`);

  const notes = readNotes(e.reviewDir);
  const nAct1End = notes.find((n) => n.text === `边界 ${lastAct1}`);
  const nAct2Start = notes.find((n) => n.text === `边界 ${firstAct2}`);
  assert.ok(nAct1End && nAct2Start, '边界意见未落盘');

  assert.equal(nAct1End.frameAnchor.absoluteFrame, lastAct1);
  assert.match(nAct1End.frameAnchor.shotId, /^seq:.*Act1-深海浮游#0$/);
  assert.equal(nAct1End.frameAnchor.shotRelativeFrame, lastAct1);
  assert.equal(nAct1End.frameAnchor.actId, null);
  assert.equal(nAct1End.frameAnchor.actRelativeFrame, null);

  assert.equal(nAct2Start.frameAnchor.absoluteFrame, firstAct2);
  assert.match(nAct2Start.frameAnchor.shotId, /^seq:.*Act2-机械剖面#0$/);
  assert.equal(nAct2Start.frameAnchor.shotRelativeFrame, 0);
  assert.equal(nAct2Start.frameAnchor.actId, null);
  assert.equal(nAct2Start.frameAnchor.actRelativeFrame, null);
});

// ---------------------------------------------------------------- 点选 + 源码定位

test('示例：第一幕稳定元素各点一次（信标 circle + data-review-id + 源码定位 Act1.tsx）', async () => {
  assert.equal(await gotoFrame(45), 45);
  await enablePicking(e.page);
  await clickAt(e, AT.act1Beacon.x, AT.act1Beacon.y);
  await saveNote('第一幕 信标');

  const note = readNotes(e.reviewDir).find((n) => n.text === '第一幕 信标');
  assert.ok(note?.fingerprint, '第一幕点选未产生指纹');
  assert.equal(note.fingerprint.tagName, 'circle');
  assert.equal(note.fingerprint.dataReviewId, 'act1-beacon');
  assert.ok(note.fingerprint.sourceLocation, '缺 sourceLocation');
  assert.match(note.fingerprint.sourceLocation.file, /Act1\.tsx$/);
  assert.ok(note.fingerprint.bbox.width > 0);
  assert.match(note.frameAnchor.shotId, /^seq:.*Act1-深海浮游#0$/);
  assert.equal(note.frameAnchor.actId, null);
});

test('示例：第二幕稳定元素各点一次（齿轮 + 源码定位 Act2.tsx）', async () => {
  assert.equal(await gotoFrame(240), 240);
  await enablePicking(e.page);
  await clickAt(e, AT.act2Gear.x, AT.act2Gear.y);
  await saveNote('第二幕 齿轮');

  const note = readNotes(e.reviewDir).find((n) => n.text === '第二幕 齿轮');
  assert.ok(note?.fingerprint, '第二幕点选未产生指纹');
  assert.equal(note.fingerprint.tagName, 'circle');
  assert.equal(note.fingerprint.dataReviewId, 'act2-gear');
  assert.ok(note.fingerprint.sourceLocation, '缺 sourceLocation');
  assert.match(note.fingerprint.sourceLocation.file, /Act2\.tsx$/);
  assert.match(note.frameAnchor.shotId, /^seq:.*Act2-机械剖面#0$/);
  assert.equal(note.frameAnchor.actId, null);
});

// ---------------------------------------------------------------- 两幕意见重载

test('示例：两幕意见落盘后在 UI 重载仍完整（序列键 / 帧都在）', async () => {
  const before = readNotes(e.reviewDir);
  assert.ok(before.length >= 2, `落盘意见过少：${before.length}`);

  await e.page.reload({waitUntil: 'load'});
  await e.page.waitForSelector('[data-testid=note-item]', {timeout: 30000});
  await e.page.waitForTimeout(800);

  const items = await e.page.$$eval('[data-testid=note-item]', (nodes) =>
    nodes.map((n) => n.textContent ?? ''),
  );
  const joined = items.join('\n');
  assert.match(joined, /第一幕 信标/);
  assert.match(joined, /第二幕 齿轮/);
  assert.match(joined, /Act1-深海浮游/);
  assert.match(joined, /Act2-机械剖面/);
  assert.match(joined, /帧 45/);
  assert.match(joined, /帧 240/);

  // 重新读盘：仍然两条独立 shot/act/frame
  const after = readNotes(e.reviewDir);
  const act1 = after.find((n) => n.text === '第一幕 信标');
  const act2 = after.find((n) => n.text === '第二幕 齿轮');
  assert.match(act1.frameAnchor.shotId, /^seq:.*Act1-深海浮游#0$/);
  assert.equal(act1.frameAnchor.absoluteFrame, 45);
  assert.match(act2.frameAnchor.shotId, /^seq:.*Act2-机械剖面#0$/);
  assert.equal(act2.frameAnchor.absoluteFrame, 240);
});

// ---------------------------------------------------------------- 两幕截图（供人工快速查看）

test('示例：导出两幕截图到 ~/tmp（绝对路径见断言消息）', async () => {
  // 重新加载以清掉上次选中残留的高亮框，截图更干净
  await e.page.reload({waitUntil: 'load'});
  await e.page.waitForSelector('[data-composition-width]', {timeout: 30000});
  await e.page.waitForTimeout(1200);

  assert.equal(await gotoFrame(45), 45);
  await e.page.waitForTimeout(400);
  const act1Path = path.join(shotsDir, 'act1-frame45.png');
  await e.page.locator('[data-composition-width]').screenshot({path: act1Path});

  assert.equal(await gotoFrame(240), 240);
  await e.page.waitForTimeout(400);
  const act2Path = path.join(shotsDir, 'act2-frame240.png');
  await e.page.locator('[data-composition-width]').screenshot({path: act2Path});

  for (const p of [act1Path, act2Path]) {
    assert.ok(fs.existsSync(p), `截图未生成：${p}`);
    assert.ok(fs.statSync(p).size > 5000, `截图过小：${p}`);
  }
  console.log(`[截图] 第一幕 45 帧：${act1Path}`);
  console.log(`[截图] 第二幕 240 帧：${act2Path}`);
});

// ---------------------------------------------------------------- 序列结构变化 → 复核提示

test('示例：原生锚点在序列结构变化后显示「需人工复核」且原值保留', async () => {
  // 时间轴不再是输入（R11-SEQ-05），复核只能由**被审工程的序列结构**变化触发。
  // 示例工程只读，因此复制到 ~/tmp 改副本：把第一幕的 `<Sequence>` 拆成两段，
  // 使第一幕意见的结构键（`…/Act1-深海浮游#0`）在重建后不存在。
  const copy = uniqueDir('vr-example-split');
  fs.cpSync(EXAMPLE, copy, {
    recursive: true,
    // 只排除 `node_modules` 与 review 输出目录本身。
    // 不能写 `includes('/review')`：示例目录名 `review-animation` 会被误伤，副本变空。
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'node_modules' && base !== 'review';
    },
  });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(copy, 'node_modules'), 'dir');

  // 改副本前先记下示例里已有的意见（`e.reviewDir` 是 ~/tmp 唯一目录，源工程不受影响）。
  const existing = readNotes(e.reviewDir);
  const act1Note = existing.find((n) => n.text === '第一幕 信标');
  assert.ok(act1Note, '前置：第一幕意见应已落盘');
  assert.match(act1Note.frameAnchor.shotId, /^seq:.*Act1-深海浮游#0$/);

  const srcFile = path.join(copy, 'src/index.tsx');
  const source = fs.readFileSync(srcFile, 'utf8');
  const changed = source.replace(
    'name="Act1-深海浮游"',
    'name="Act1a-深海浮游"',
  );
  assert.notEqual(changed, source, '未能在副本里改到第一幕的 <Sequence>（示例结构变了？）');
  fs.writeFileSync(srcFile, changed);

  await e.context.close();
  await e.browser.close();
  await e.stopCli();

  e = await openE2EProject({
    projectDir: copy,
    reviewDir: e.reviewDir,
    viewport: {width: 1440, height: 900},
  });
  await e.page.waitForSelector('[data-testid=note-item]', {timeout: 30000});
  await e.page.waitForTimeout(1500);

  const reviewCount = await e.page.locator('[data-testid=note-review]').count();
  assert.ok(reviewCount >= 1, '序列结构变化后未出现「需人工复核」提示');
  const reviewText = (await e.page.textContent('[data-testid=note-review]')) ?? '';
  assert.match(reviewText, /需人工复核/);

  // 原锚点与绝对帧必须保留展示（R5.2：不得静默错位）
  const items = (await e.page.textContent('[data-testid=notes-list]')) ?? '';
  assert.match(items, /帧 45/, '绝对帧未保留');
  assert.match(items, /Act1-深海浮游/, '原序列键未保留展示');

  // 落盘值未被改写
  const notes = readNotes(e.reviewDir);
  const stored = notes.find((n) => n.text === '第一幕 信标');
  assert.equal(stored.frameAnchor.absoluteFrame, 45);
  assert.equal(stored.frameAnchor.shotId, act1Note.frameAnchor.shotId);
  assert.equal(stored.frameAnchor.shotRelativeFrame, 45);
});

test('示例：全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
