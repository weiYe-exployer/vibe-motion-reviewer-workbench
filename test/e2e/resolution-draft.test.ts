/** 历史意见与新建草稿隔离（真实浏览器，独立夹具 Anchors-16x9）。
 *
 * 依据决策 4：选择历史意见只选中该记录，旧指纹/旧实例/旧帧都不得进入新建草稿；
 * 原帧离开原镜头时提示帧锚失效，不得自动跳到另一幕。
 *
 * 交互只用真实鼠标与键盘。所有断言落在可见文案、可点击性、跳帧结果与
 * `feedback.json` 字节上。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {
  AT,
  COMP,
  closeAnchorE2E,
  currentFrame,
  hasInvalidationNotice,
  noteItem,
  openAnchorE2E,
  readFeedbackBytes,
  readNotes,
  reload,
  seekToFrame,
  writeNotes,
  type AnchorE2E,
} from './anchor-helpers.ts';

const REVIEW = 'res-e2e-draft';

let e: AnchorE2E;

/** 历史意见（带元素指纹）：已撤回，仍在列表里可选中。 */
function historyNote(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'seed-history',
    status: 'withdrawn',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T02:00:00.000Z',
    compositionId: COMP.id,
    frameAnchor: {absoluteFrame: 20, shotId: 'A1', shotRelativeFrame: 20, actId: 1, actRelativeFrame: 20},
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
    category: 'other',
    text: '历史意见（带旧指纹）',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
    withdrawnAt: '2026-11-30T02:00:00.000Z',
    ...overrides,
  };
}

/** 原锚定在 A1 的帧 150 已越出 A1（A1 只到 60），落到 A2。 */
function staleFrameNote(): Record<string, unknown> {
  return historyNote({
    id: 'seed-stale',
    text: '越出原镜头的历史意见',
    frameAnchor: {absoluteFrame: 150, shotId: 'A1', shotRelativeFrame: 150, actId: 1, actRelativeFrame: 150},
  });
}

before(async () => {
  e = await openAnchorE2E(REVIEW, {notes: [historyNote(), staleFrameNote()]});
});

after(async () => {
  if (e) await closeAnchorE2E(e);
});

/** 新建面板里当前显示的草稿元素（`整帧` 表示没有元素指纹）。 */
async function draftElementText(): Promise<string> {
  const el = e.page.locator('.draft__element').first();
  return ((await el.textContent()) ?? '').trim();
}

async function selectHistoryNote(): Promise<void> {
  await e.page.click('[data-testid=note-tab-history]');
  await e.page.waitForTimeout(150);
  const item = noteItem(e.page, '历史意见（带旧指纹）');
  await item.first().waitFor({timeout: 10000});
  await item.first().click();
  await e.page.waitForTimeout(250);
}

test('D-01 选中历史意见只选中记录：新建草稿不带入旧指纹', async () => {
  await seekToFrame(e, 20);
  await reload(e);
  await selectHistoryNote();

  const draft = await draftElementText();
  assert.equal(draft, '整帧', `选中历史意见后草稿不应带入旧元素，实际「${draft}」`);
});

test('D-02 选中历史意见后保存新意见：使用当前帧，不继承历史锚点', async () => {
  await reload(e);
  await seekToFrame(e, 30);
  await selectHistoryNote();

  const before = readNotes(e.reviewDir).length;
  const text = `新意见不继承-${Date.now()}`;
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(600);

  const notes = readNotes(e.reviewDir);
  assert.equal(notes.length, before + 1, '新意见未落盘');
  const created = notes.find((n) => n.text === text)!;
  assert.equal(created.fingerprint, null, '新意见继承了历史意见的旧指纹');
  assert.equal(created.frameAnchor.absoluteFrame, 30, '新意见应使用当前帧');
  assert.notEqual(created.id, 'seed-history', '新意见复用了历史意见 ID');
});

test('D-05 先选历史意见，再真实点选新元素：新意见指向新元素，历史意见不变', async () => {
  await reload(e);
  const historyBefore = JSON.stringify(readNotes(e.reviewDir).find((n) => n.id === 'seed-history'));
  await selectHistoryNote();

  // 真实点选另一个元素。
  const pressed = await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed');
  if (pressed !== 'true') await e.page.click('[data-testid=btn-pick]');
  await e.page.waitForSelector('[data-testid=hit-layer]', {timeout: 5000});
  const p = await e.at(AT.instance1.x, AT.instance1.y);
  await e.page.mouse.move(p.x, p.y);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(p.x, p.y);
  await e.page.waitForTimeout(250);

  const text = `点选后的新意见-${Date.now()}`;
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(600);

  const notes = readNotes(e.reviewDir);
  const created = notes.find((n) => n.text === text)!;
  assert.ok(created, '新意见未落盘');
  assert.ok(created.fingerprint, '新意见应指向刚点选的元素');
  assert.equal(created.fingerprint.tagName, 'rect', `新意见应指向 rect，实际 ${created.fingerprint.tagName}`);
  assert.equal(
    JSON.stringify(notes.find((n) => n.id === 'seed-history')),
    historyBefore,
    '新点选改写了历史意见',
  );
});

test('D-03 旧锚点历史意见：可读可选中，不因无序列被判失效（零迁移）', async () => {
  // 时间轴退役后（R11-SEQ-05），`A1` / `A2` 这类历史镜头名不可能出现在原生序列树里。
  // 按设计 §5.2，旧锚点**只读展示**，不参与序列校验、不标需复核。
  await reload(e);
  await e.page.click('[data-testid=note-tab-history]');
  await e.page.waitForTimeout(200);

  await seekToFrame(e, 0);
  const item = noteItem(e.page, '越出原镜头的历史意见');
  await item.first().waitFor({timeout: 10000});
  await item.first().click();
  await e.page.waitForTimeout(400);

  const text = (await item.first().textContent()) ?? '';
  assert.match(text, /帧 150/, '旧锚点的绝对帧必须保留展示');
  assert.match(text, /A1/, '旧锚点的原 shotId 必须保留展示');
  assert.doesNotMatch(text, /需人工复核|帧锚失效/, '旧锚点不得因无序列被误判失效');
  assert.equal(
    await hasInvalidationNotice(item.first()),
    false,
    '旧锚点不应给出「定位失效」提示',
  );
});

test('D-04 点击时间轴刻度选中记录：草稿不变化', async () => {
  // 只留一条历史意见，避免多个刻度在同一位置重叠（点击会被相邻刻度拦截）。
  writeNotes(e.reviewDir, [historyNote()]);
  await reload(e);
  await seekToFrame(e, 10);
  const before = await draftElementText();

  // 时间轴刻度（note marker）点击 → 选中记录。
  // 选择器兼容两版命名：data-testid=timeline-note 或既有 .timeline__mark。
  const marker = e.page.locator('[data-testid=timeline-note], .timeline__mark').first();
  await marker.waitFor({timeout: 10000});
  await marker.click();
  await e.page.waitForTimeout(400);

  assert.equal(await draftElementText(), before, '点击刻度改变了新建草稿');
});

test('D-06 已选中历史意见按 Esc：只清空草稿选择，不改历史记录', async () => {
  await reload(e);
  const before = readFeedbackBytes(e.reviewDir);
  const historyBefore = JSON.stringify(readNotes(e.reviewDir).find((n) => n.id === 'seed-history'));

  await selectHistoryNote();
  await e.page.keyboard.press('Escape');
  await e.page.waitForTimeout(200);

  assert.equal(readFeedbackBytes(e.reviewDir), before, '按 Esc 触发了写盘');
  assert.equal(
    JSON.stringify(readNotes(e.reviewDir).find((n) => n.id === 'seed-history')),
    historyBefore,
    '按 Esc 改动了历史记录',
  );
});
