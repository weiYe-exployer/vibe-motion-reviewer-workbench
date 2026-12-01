/** R6 意见保存与重载、状态机、源码位置展示 + R5 帧锚定复核提示（E2E）。 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  openE2E,
  closeE2E,
  enablePicking,
  clickAt,
  readNotes,
  seekToFrame,
  currentFrame,
  type E2E,
  MAIN,
  AT,
} from './helpers.ts';

let e: E2E;

before(async () => {
  e = await openE2E('r6', {viewport: {width: 1440, height: 900}});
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

test('R6 E2E 整帧意见：不点选直接保存，落盘 fingerprint=null 并在列表显示「整帧」', async () => {
  await seekToFrame(e, 42, MAIN.durationInFrames);
  const frame = await currentFrame(e);
  await e.page.fill('[data-testid=note-text]', '整帧意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const notes = readNotes(e.reviewDir);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].fingerprint, null);
  assert.equal(notes[0].frameAnchor.absoluteFrame, frame);
  assert.equal(notes[0].status, 'open');

  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(panel, /整帧意见/);
});

test('R6 E2E 元素意见：点选后保存，落盘含完整指纹，重载后仍在', async () => {
  await enablePicking(e.page);
  await clickAt(e, AT.circle.x, AT.circle.y);
  await e.page.fill('[data-testid=note-text]', '元素意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const saved = readNotes(e.reviewDir)[0];
  assert.equal(saved.fingerprint.tagName, 'circle');
  assert.ok(saved.fingerprint.bbox.width > 0);
  assert.equal(saved.fingerprint.dataReviewId, 'hero-circle');
  assert.ok(saved.fingerprint.cssPath.length > 0);

  // 重载：意见应仍在列表中，且元素描述可见
  await e.page.reload({waitUntil: 'load'});
  await e.page.waitForSelector('[data-testid=note-item]', {timeout: 20000});
  const panel = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(panel, /元素意见/);
  assert.match(panel, /circle/);
});

test('R6 E2E 源码位置展示：意见条目显示 file:line', async () => {
  await enablePicking(e.page);
  await clickAt(e, AT.circle.x, AT.circle.y);
  await e.page.fill('[data-testid=note-text]', '源码位置展示');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const saved = readNotes(e.reviewDir)[0];
  assert.ok(saved.fingerprint.sourceLocation, '指纹缺 sourceLocation');

  const item = (await e.page.textContent('[data-testid=note-item]')) ?? '';
  assert.match(
    item,
    new RegExp(`${saved.fingerprint.sourceLocation.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:${saved.fingerprint.sourceLocation.line}`),
    `列表未显示源码位置：${item.slice(0, 200)}`,
  );
});

test('R6 E2E 状态机：open → fixed → verified 在 UI 上可点击并持久化', async () => {
  await e.page.fill('[data-testid=note-text]', '状态流转');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  // open 状态下只应出现「已修」「已驳回」
  const buttons = await e.page.$$eval('[data-testid=note-item] button', (bs) =>
    bs.map((b) => b.textContent?.trim()),
  );
  assert.ok(buttons.includes('已修'));
  assert.ok(!buttons.includes('已验证'), 'open 状态不应直接出现「已验证」');
  assert.ok(!buttons.includes('已驳回'), '契约收紧后 open 不可直接驳回');

  await e.page.locator('[data-testid=note-item] button', {hasText: '已修'}).click();
  await e.page.waitForTimeout(900);
  assert.equal(readNotes(e.reviewDir)[0].status, 'fixed');

  await e.page.locator('[data-testid=note-item] button', {hasText: '已验证'}).click();
  await e.page.waitForTimeout(900);
  const verified = readNotes(e.reviewDir)[0];
  assert.equal(verified.status, 'verified');
  assert.ok(verified.verifiedAt, 'verified 状态缺 verifiedAt');
});

test('R6 E2E 删除：点击删除后从列表与文件消失', async () => {
  await e.page.fill('[data-testid=note-text]', '待删除');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);
  assert.equal(readNotes(e.reviewDir).length, 1);

  await e.page.locator('[data-testid=note-item] button', {hasText: '删除'}).click();
  await e.page.waitForTimeout(900);
  assert.equal(readNotes(e.reviewDir).length, 0);
  const items = await e.page.locator('[data-testid=note-item]').count();
  assert.equal(items, 0);
});

test('R5-FRAME E2E 绝对帧复核：镜头表改动使帧越出原镜头 → UI 显示「需人工复核」', async () => {
  // 用带镜头表的 review-dir 写入一条 S1 意见（通过 UI 直接创建）
  const timeline = {
    version: 1,
    compositions: {
      'Rich-16x9': {
        version: 1,
        fps: 30,
        acts: [],
        shots: [
          {shotId: 'S1', start: 0, durationInFrames: 50, actId: null},
          {shotId: 'S2', start: 50, durationInFrames: 250, actId: null},
        ],
      },
    },
  };
  const timelinePath = path.join(e.reviewDir, 'timeline.json');
  fs.writeFileSync(timelinePath, JSON.stringify(timeline));

  // 重启服务让时间轴生效（同一 review-dir）
  const {startServer} = await import('../../src/server/index.ts');
  const {resolveProject} = await import('../../src/server/project.ts');
  const {FIXTURE} = await import('./helpers.ts');
  await closeE2E(e);
  e = await openE2E('r6', {
    viewport: {width: 1440, height: 900},
    reviewDir: e.reviewDir,
  });
  await e.page.waitForTimeout(800);

  // 在 S1 内（帧 10）创建一条意见
  await seekToFrame(e, 10, MAIN.durationInFrames);
  await e.page.fill('[data-testid=note-text]', 'S1 内的意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(1000);

  const saved = readNotes(e.reviewDir)[0];
  assert.equal(saved.frameAnchor.shotId, 'S1', `期望锚到 S1，实际 ${saved.frameAnchor.shotId}`);
  assert.equal(saved.frameAnchor.absoluteFrame, 10);

  // 改表：S1 缩短为 [0,5)，帧 10 越出
  const shrunk = {
    version: 1,
    compositions: {
      'Rich-16x9': {
        version: 1,
        fps: 30,
        acts: [],
        shots: [
          {shotId: 'S1', start: 0, durationInFrames: 5, actId: null},
          {shotId: 'S2', start: 5, durationInFrames: 295, actId: null},
        ],
      },
    },
  };
  fs.writeFileSync(timelinePath, JSON.stringify(shrunk));

  await closeE2E(e);
  e = await openE2E('r6', {
    viewport: {width: 1440, height: 900},
    reviewDir: e.reviewDir,
  });
  await e.page.waitForTimeout(1200);

  const review = await e.page.locator('[data-testid=note-review]').count();
  assert.equal(review, 1, '帧越出原镜头后，UI 未显示「需人工复核」');
  const text = (await e.page.textContent('[data-testid=note-review]')) ?? '';
  assert.match(text, /需人工复核/);

  // R5.2：原 shotId 与绝对帧必须保留展示（在条目头部，不要求复核文案里重复）
  const item = (await e.page.textContent('[data-testid=note-item]')) ?? '';
  assert.match(item, /帧 10/, '绝对帧未保留展示');
  assert.match(item, /S1/, '原镜头 ID 未保留展示');
});

test('R5-FRAME E2E 表被移除 → 真实镜头锚显示需复核', async () => {
  const timelinePath = path.join(e.reviewDir, 'timeline.json');
  const withTable = {
    version: 1,
    compositions: {
      'Rich-16x9': {
        version: 1,
        fps: 30,
        acts: [],
        shots: [{shotId: 'S1', start: 0, durationInFrames: 300, actId: null}],
      },
    },
  };
  fs.writeFileSync(timelinePath, JSON.stringify(withTable));
  await closeE2E(e);
  e = await openE2E('r6', {viewport: {width: 1440, height: 900}, reviewDir: e.reviewDir});
  await e.page.waitForTimeout(800);

  await seekToFrame(e, 10, MAIN.durationInFrames);
  await e.page.fill('[data-testid=note-text]', '有表的意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(1000);
  assert.equal(readNotes(e.reviewDir)[0].frameAnchor.shotId, 'S1');

  // 移除整张表（删文件）
  fs.rmSync(timelinePath, {force: true});
  await closeE2E(e);
  e = await openE2E('r6', {viewport: {width: 1440, height: 900}, reviewDir: e.reviewDir});
  await e.page.waitForTimeout(1200);

  assert.equal(await e.page.locator('[data-testid=note-review]').count(), 1, '表被移除后未提示复核');
});

test('R6 E2E 全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
