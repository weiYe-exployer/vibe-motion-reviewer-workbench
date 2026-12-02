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
  freshReviewDir,
  FIXTURE,
  type E2E,
  MAIN,
  AT,
} from './helpers.ts';
import {uniqueDir} from '../support/fixtures.ts';

const REPO = path.resolve(import.meta.dirname, '../..');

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

test('R11-SEQ-04 E2E 序列结构变化 → 原生锚点需复核；旧锚点不因无序列被误判', async () => {
  // 时间轴已退役（R11-SEQ-05），复核只能由**被审工程序列结构**变化触发。
  // 夹具 `e2e` 的 Rich 合成有 3 个平级 `<Sequence>`（Hero/Ghost/Pic），
  // 这里先把夹具复制到独立目录改源码，验证两条读时判定：
  //   1) 原生锚点（seq:）在序列消失后判 error → 显示「需人工复核」；
  //   2) 旧锚点（S1 等历史镜头名）不因目录里找不到而被误判。
  const copy = uniqueDir('vr-notes-split');
  fs.cpSync(FIXTURE, copy, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}node_modules`),
  });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(copy, 'node_modules'), 'dir');

  const srcFile = path.join(copy, 'src/index.tsx');
  const source = fs.readFileSync(srcFile, 'utf8');
  const renamed = source.replace('name="Hero"', 'name="HeroRenamed"');
  assert.notEqual(renamed, source, '未能在副本里改到 Hero 序列（夹具结构变了？）');
  fs.writeFileSync(srcFile, renamed);

  const reviewDir = uniqueDir('vr-notes-split-review');
  // 预置两条意见：一条原生锚点指向将被改名的 Hero，一条旧镜头锚点 S1。
  const notes = [
    {
      id: 'seed-native',
      status: 'open',
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      compositionId: MAIN.id,
      frameAnchor: {
        absoluteFrame: 10,
        shotId: 'seq:Hero#0',
        shotRelativeFrame: 10,
        actId: null,
        actRelativeFrame: null,
      },
      fingerprint: null,
      category: 'other',
      text: '原生锚点意见',
      severity: 'normal',
      agentReply: null,
      verifiedAt: null,
    },
    {
      id: 'seed-legacy',
      status: 'open',
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      compositionId: MAIN.id,
      frameAnchor: {absoluteFrame: 10, shotId: 'S1', shotRelativeFrame: 10, actId: 1, actRelativeFrame: 10},
      fingerprint: null,
      category: 'other',
      text: '旧镜头锚点意见',
      severity: 'normal',
      agentReply: null,
      verifiedAt: null,
    },
  ];
  fs.writeFileSync(path.join(reviewDir, 'feedback.json'), `${JSON.stringify(notes, null, 2)}\n`);

  const split = await openE2E('notes-split', {reviewDir});
  try {
    await split.page.waitForSelector('[data-testid=note-item]', {timeout: 30000});
    await split.page.waitForTimeout(1200);

    const nativeItem = split.page.locator('[data-testid=note-item]').filter({hasText: '原生锚点意见'});
    const legacyItem = split.page.locator('[data-testid=note-item]').filter({hasText: '旧镜头锚点意见'});
    assert.equal(await nativeItem.count(), 1, '原生锚点意见未读出');
    assert.equal(await legacyItem.count(), 1, '旧锚点意见未读出');

    // 原生锚点：序列改名 → 需复核，原键与绝对帧保留展示。
    const nativeText = (await nativeItem.textContent()) ?? '';
    assert.match(nativeText, /需人工复核/, '序列消失后原生锚点应提示需复核');
    assert.match(nativeText, /Hero#0/, '原序列键应保留展示');
    assert.match(nativeText, /帧 10/, '绝对帧应保留展示');

    // 旧锚点：不因「目录里没有 S1」被误判。
    const legacyText = (await legacyItem.textContent()) ?? '';
    assert.doesNotMatch(legacyText, /需人工复核/, '旧锚点不得因无序列被误判需复核');
    assert.match(legacyText, /帧 10/);

    // 落盘值一个字节都不改。
    const onDisk = readNotes(reviewDir);
    assert.deepEqual(onDisk.find((n) => n.id === 'seed-native').frameAnchor, notes[0].frameAnchor);
    assert.deepEqual(onDisk.find((n) => n.id === 'seed-legacy').frameAnchor, notes[1].frameAnchor);
  } finally {
    await closeE2E(split);
  }
});

test('R11-SEQ-05 E2E review/timeline.json 存在时无提示条、不影响新建意见', async () => {
  const reviewDir = freshReviewDir('ignored-timeline');
  fs.writeFileSync(path.join(reviewDir, 'timeline.json'), '{ not json at all');
  const s = await openE2E('ignored-timeline', {reviewDir});
  try {
    await s.page.waitForTimeout(600);
    assert.equal(
      await s.page.locator('[data-testid=timeline-banner]').count(),
      0,
      '时间轴提示条应已退役（R11-SEQ-05）',
    );
    const body = await s.page.evaluate(() => document.body.innerText);
    assert.doesNotMatch(body, /timeline\.json/);

    await seekToFrame(s, 10, MAIN.durationInFrames);
    await s.page.fill('[data-testid=note-text]', '非法时间轴不影响新建');
    await s.page.click('[data-testid=note-save]');
    await s.page.waitForTimeout(800);
    const saved = readNotes(reviewDir).find((n) => n.text === '非法时间轴不影响新建');
    assert.ok(saved, 'timeline.json 非法时新建意见失败');
    assert.match(saved.frameAnchor.shotId, /^(seq:|Rich-16x9)/);
  } finally {
    await closeE2E(s);
  }
});

test('R6 E2E 全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
