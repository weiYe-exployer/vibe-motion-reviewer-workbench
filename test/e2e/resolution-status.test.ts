/** 意见两态 · 真实浏览器（Playwright，独立夹具 Anchors-16x9）。
 *
 * 覆盖协调裁决里「日常 UI 无强制人工确认、无单独待复核步骤」与两态呈现：
 * - `open` = 未修正，`fixed` = 已修改；`verified` 作为旧历史可读，不出现「待修复」标签。
 * - `fixed` 展示完成回执与修改摘要；`open` 没有回执区。
 * - 已修改意见停用默认源码定位，但历史详情保留原位置。
 * - 选中历史意见不写盘（`feedback.json` 字节不变）。
 *
 * 交互只用真实鼠标与键盘；Agent 完成动作通过运行中工作台的本地 HTTP 端点触发
 * （协调裁决：本轮复用本地 HTTP，不另做 CLI 离线直写）。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {
  AT,
  COMP,
  closeAnchorE2E,
  completeViaHttp,
  currentFrame,
  hasCurrentLocation,
  hasJumpControl,
  noteItem,
  openAnchorE2E,
  pickAndSave,
  readFeedbackBytes,
  readNotes,
  reload,
  showsOriginalLocation,
  writeNotes,
  type AnchorE2E,
} from './anchor-helpers.ts';

const REVIEW = 'res-e2e-status';

let e: AnchorE2E;

before(async () => {
  e = await openAnchorE2E(REVIEW);
});

after(async () => {
  if (e) await closeAnchorE2E(e);
});

/** 一条与 v1 同构的已落盘意见（无台账字段），用于构造历史/旧数据前置。 */
function seededNote(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: `seed-${Math.random().toString(36).slice(2, 10)}`,
    status: 'open',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    compositionId: COMP.id,
    frameAnchor: {absoluteFrame: 20, shotId: 'A1', shotRelativeFrame: 20, actId: 1, actRelativeFrame: 20},
    fingerprint: null,
    category: 'other',
    text: '占位',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
    ...overrides,
  };
}

function revisionOf(note: any): number {
  return typeof note.revision === 'number' ? note.revision : 0;
}

test('S-04 已修改展示完成回执与修改摘要；未修正没有回执区', async () => {
  await reload(e);

  const openNote = await pickAndSave(e, AT.stable, `未修正意见-${Date.now()}`);
  const doneText = `已修改意见-${Date.now()}`;
  const toComplete = await pickAndSave(e, AT.instance1, doneText);
  const res = await completeViaHttp(e, toComplete.id, revisionOf(toComplete), '已把方块改成圆角');
  assert.equal(res.status, 200, `完成端点应成功：${res.status} ${res.body}`);

  await reload(e);

  const fixedItem = noteItem(e.page, doneText);
  await fixedItem.first().waitFor({timeout: 10000});
  const fixedText = (await fixedItem.first().textContent()) ?? '';
  assert.match(fixedText, /已把方块改成圆角/, '已修改意见应展示完成回执里的修改摘要');
  assert.match(fixedText, /已修|已修改/, '已修改意见应标为已修改');

  const openItem = noteItem(e.page, openNote.text);
  await openItem.first().waitFor({timeout: 10000});
  const openText = (await openItem.first().textContent()) ?? '';
  assert.doesNotMatch(openText, /已把方块改成圆角|完成回执|修改摘要/, '未修正意见不应出现回执区');
});

test('S-05 verified 作为旧历史可读：不出现「待修复」标签，也不提供当前定位跳转', async () => {
  const verified = seededNote({
    id: 'seed-verified',
    status: 'verified',
    verifiedAt: '2026-11-30T01:00:00.000Z',
    text: '旧已验证意见',
    fingerprint: {
      tagName: 'circle',
      text: null,
      attributes: {},
      cssPath: 'svg:nth-child(1) > circle:nth-child(1)',
      bbox: {x: 120, y: 120, width: 80, height: 80},
      sourceLocation: null,
      dataReviewId: 'anchors-stable',
      jsxAnchor: {
        definitionId: 'src/index.tsx:30:9',
        file: 'src/index.tsx',
        tagName: 'circle',
        start: {line: 30, column: 9},
        end: {line: 30, column: 90},
        sourceSha256: 'a'.repeat(64),
        instance: {kind: 'data-review-id', value: 'anchors-stable'},
        instanceRisk: 'none',
        precision: 'element',
      },
    },
  });
  const existing = readNotes(e.reviewDir).filter((n) => n.id !== 'seed-verified');
  writeNotes(e.reviewDir, [...existing, verified]);
  await reload(e);

  // 切到历史页签查看。
  await e.page.click('[data-testid=note-tab-history]');
  await e.page.waitForTimeout(200);

  const item = noteItem(e.page, '旧已验证意见');
  await item.first().waitFor({timeout: 10000});
  const text = (await item.first().textContent()) ?? '';
  assert.doesNotMatch(text, /待修复|未修正/, '旧已验证意见不应被标成待修复');
  assert.equal(await hasJumpControl(item.first()), false, '旧已验证意见不应提供当前定位跳转');
  assert.equal(await hasCurrentLocation(item.first()), false, '旧已验证意见不应显示当前定位');
  assert.equal(await showsOriginalLocation(item.first()), true, '历史详情应保留原位置');
});

test('L-02 已修改停用默认源码定位，但历史详情保留原位置', async () => {
  await reload(e);
  const text = `停用定位-${Date.now()}`;
  const note = await pickAndSave(e, AT.stable, text);
  assert.ok(note.fingerprint?.jsxAnchor, '前置：点选落盘应带精确 JSX 锚点');

  const res = await completeViaHttp(e, note.id, revisionOf(note), '已处理');
  assert.equal(res.status, 200, res.body);
  await reload(e);

  const item = noteItem(e.page, text);
  await item.first().waitFor({timeout: 10000});
  assert.equal(await hasJumpControl(item.first()), false, '已修改意见不应提供当前定位跳转');
  assert.equal(await hasCurrentLocation(item.first()), false, '已修改意见不应显示当前定位');
  assert.equal(await showsOriginalLocation(item.first()), true, '已修改意见的历史详情应保留原位置');
});

test('S-06 选中历史意见不写盘：feedback.json 字节不变', async () => {
  await reload(e);
  const before = readFeedbackBytes(e.reviewDir);
  const item = e.page.locator('[data-testid=note-item]').first();
  await item.waitFor({timeout: 10000});
  await item.click();
  await e.page.waitForTimeout(400);
  assert.equal(readFeedbackBytes(e.reviewDir), before, '选中意见触发了写盘');
});

test('L-03 已修改且源码已改：不出现「定位失效」这类暗示未完成的提示，状态不变', async () => {
  // 直接播种一条已修改意见：锚点指向当前构建不存在的定义（模拟源码已改）。
  const fixed = seededNote({
    id: 'seed-fixed-drifted',
    status: 'fixed',
    text: '已修改且源码变了',
    fingerprint: {
      tagName: 'circle',
      text: null,
      attributes: {},
      cssPath: 'svg:nth-child(1) > circle:nth-child(1)',
      bbox: {x: 120, y: 120, width: 80, height: 80},
      sourceLocation: null,
      dataReviewId: 'anchors-stable',
      jsxAnchor: {
        definitionId: 'src/index.tsx:999:9',
        file: 'src/index.tsx',
        tagName: 'circle',
        start: {line: 999, column: 9},
        end: {line: 999, column: 90},
        sourceSha256: 'b'.repeat(64),
        instance: {kind: 'data-review-id', value: 'anchors-stable'},
        instanceRisk: 'none',
        precision: 'element',
      },
    },
  });
  const existing = readNotes(e.reviewDir).filter((n) => n.id !== 'seed-fixed-drifted');
  writeNotes(e.reviewDir, [...existing, fixed]);
  await reload(e);

  const item = noteItem(e.page, '已修改且源码变了');
  await item.first().waitFor({timeout: 10000});
  const body = (await item.first().textContent()) ?? '';
  assert.doesNotMatch(body, /定位失效|源码定位已失效/, '已修改意见不应提示定位失效');
  assert.match(body, /已修|已修改/, '状态应仍为已修改');

  const stored = readNotes(e.reviewDir).find((n) => n.id === 'seed-fixed-drifted');
  assert.equal(stored.status, 'fixed', '读取视图不得改动处理状态');
});

test('F-03 已修改但帧仍有效：帧可跳，源码定位仍停用（两件事独立）', async () => {
  await reload(e);
  const text = `帧有效定位停用-${Date.now()}`;
  const note = await pickAndSave(e, AT.stable, text);
  const res = await completeViaHttp(e, note.id, revisionOf(note), '已完成');
  assert.equal(res.status, 200, res.body);
  await reload(e);

  const item = noteItem(e.page, text);
  await item.first().waitFor({timeout: 10000});
  await item.first().click();
  await e.page.waitForTimeout(400);

  assert.equal(await currentFrame(e), note.frameAnchor.absoluteFrame, '点击已修改意见应能跳到原帧');
  assert.equal(await hasJumpControl(item.first()), false, '帧有效不得恢复已修改意见的源码定位');
});

test('页面无 console error / pageerror', async () => {
  await reload(e);
  await e.page.waitForTimeout(500);
  assert.deepEqual(e.errors, [], `页面出现错误：${e.errors.join('\n')}`);
});
