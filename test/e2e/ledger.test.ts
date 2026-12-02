/** 台账式意见管理 · 两幕真实 CLI + Playwright（R6-LEDGER 端到端，L08）。
 *
 * 用仓库内示例（`examples/review-animation`，ReviewDemo-16x9，A1 90 帧 + A2 300 帧，共 390 帧），
 * 走真实 CLI（`--port 0`、`--no-open`、隔离 `--review-dir`）与真实鼠标/键盘输入。
 *
 * 断言只落在可观察面：`feedback.json` 字段与状态、`feedback.md` / `handoff.md` 文本、
 * 页面可见文案。UI 控件按当前工作台实现驱动（确认对话框、替代目标下拉），
 * 但不绑定与契约无关的样式细节。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {openE2EProject, readNotes, currentFrame, type CliE2E} from './helpers.ts';
import {userHome} from '../support/fixtures.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const EXAMPLE = path.join(REPO, 'examples/review-animation');

/** 示例总帧数（A1 90 + A2 300）。 */
const TOTAL = 390;
/** 第二幕起始帧：A1 = [0, 90)，A2 = [90, 390)。 */
const ACT2_START = 90;
/** 两幕各自的中段帧（第一幕 45、第二幕 240）。 */
const ACT1_FRAME = 45;
const ACT2_FRAME = 240;
/** 示例 README §6 的稳定点选目标（合成坐标）。 */
const AT = {
  act1Beacon: {x: 1520, y: 330},
  act2Gear: {x: 760, y: 540},
};

let e: CliE2E;

before(async () => {
  fs.mkdirSync(path.join(userHome(), 'tmp'), {recursive: true});
  e = await openE2EProject({
    projectDir: EXAMPLE,
    viewport: {width: 1440, height: 900},
  });
  // 所有 window.confirm 一律接受（真实点击仍由用例驱动）。
  e.page.on('dialog', (dialog) => void dialog.accept());
});

after(async () => {
  if (e) {
    await e.context.close();
    await e.browser.close();
    await e.stopCli();
  }
});

// ---------------------------------------------------------------- 真实输入辅助

async function gotoFrame(target: number): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '时间轴轨道不可见');
  await e.page.mouse.click(box.x + box.width * Math.min(0.999, target / (TOTAL - 1)), box.y + box.height / 2);
  await e.page.waitForTimeout(150);
  let current = await currentFrame(e);
  if (current !== target) {
    await e.page.locator('[data-testid=timeline-track]').focus();
    for (let i = 0; i < 400 && current !== target; i++) {
      await e.page.keyboard.press(current < target ? 'ArrowRight' : 'ArrowLeft');
      await e.page.waitForTimeout(30);
      current = await currentFrame(e);
    }
  }
  assert.equal(current, target, `未能跳到帧 ${target}`);
}

async function pickAt(point: {x: number; y: number}): Promise<void> {
  const pressed = await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed');
  if (pressed !== 'true') await e.page.click('[data-testid=btn-pick]');
  await e.page.waitForSelector('[data-testid=hit-layer]', {timeout: 5000});
  const box = await e.page.locator('[data-composition-width]').boundingBox();
  assert.ok(box, '舞台不可见');
  const width = Number(await e.page.getAttribute('[data-composition-width]', 'data-composition-width'));
  const scale = box.width / width;
  await e.page.mouse.move(box.x + point.x * scale, box.y + point.y * scale);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(box.x + point.x * scale, box.y + point.y * scale);
  await e.page.waitForTimeout(250);
}

async function saveNote(text: string): Promise<void> {
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);
}

/** 切到「全部」页签，确保所有状态的条目都可见。 */
async function showAll(): Promise<void> {
  const all = e.page.locator('[data-testid=note-tab-all]');
  if (await all.count()) {
    await all.click();
    await e.page.waitForTimeout(250);
  }
}

/**
 * 按**正文元素**精确取某条意见的条目。
 *
 * 不能用 `hasText` 过滤整行：替代下拉里的 `<option>` 会渲染其它意见的正文，
 * 导致「行文本包含 X」误命中另一行（会把交接打到错误的意见上）。
 */
function noteItem(text: string) {
  return e.page
    .locator('[data-testid=note-item]')
    .filter({has: e.page.locator('.note__text', {hasText: new RegExp(`^${escapeRe(text)}$`)})})
    .first();
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 点某条意见上带 testid 的操作按钮，并等到落盘出现预期效果。
 *
 * 固定 sleep 在整套串跑时会偶发不足（UI 重载 + 写盘 + 重渲染），
 * 因此这里等按钮可用后真实点击，再轮询落盘条件；失败时给出可读诊断。
 */
async function clickNoteAction(
  text: string,
  testId: string,
  expect: (note: any) => boolean,
  describe: string,
): Promise<void> {
  await showAll();
  const item = noteItem(text);
  await item.waitFor({timeout: 10000});
  const button = item.locator(`[data-testid=${testId}]`);
  await button.waitFor({state: 'visible', timeout: 10000});
  await e.page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel) as HTMLButtonElement | null;
      return el !== null && !el.disabled;
    },
    `[data-testid=${testId}]`,
    {timeout: 10000},
  ).catch(() => {});
  await button.click();
  const deadline = Date.now() + 15000;
  for (;;) {
    const note = readNotes(e.reviewDir).find((n) => n.text === text);
    if (note && expect(note)) return;
    if (Date.now() > deadline) {
      assert.fail(
        `${describe}：落盘未出现预期效果。目标记录 ${JSON.stringify(note ?? null)}；` +
          `全部记录 ${JSON.stringify(readNotes(e.reviewDir).map((n) => ({id: n.id, text: n.text, status: n.status, handoff: n.handoff != null})))}`,
      );
    }
    await e.page.waitForTimeout(150);
  }
}

/** 点某条意见上按文案匹配的按钮（状态流转），并等到落盘状态变化。 */
async function clickNoteButton(
  text: string,
  label: RegExp,
  expect: (note: any) => boolean,
  describe: string,
): Promise<void> {
  await showAll();
  const item = noteItem(text);
  await item.waitFor({timeout: 10000});
  await item.locator('button', {hasText: label}).first().click();
  const deadline = Date.now() + 15000;
  for (;;) {
    const note = readNotes(e.reviewDir).find((n) => n.text === text);
    if (note && expect(note)) return;
    if (Date.now() > deadline) {
      assert.fail(`${describe}：落盘未出现预期效果，当前记录 ${JSON.stringify(note ?? null)}`);
    }
    await e.page.waitForTimeout(150);
  }
}

function diskNote(text: string): any {
  const note = readNotes(e.reviewDir).find((n) => n.text === text);
  assert.ok(note, `落盘缺意见：${text}`);
  return note;
}

async function apiJson(p: string): Promise<any> {
  return fetch(`${e.server.url}${p}`).then((r) => r.json() as Promise<any>);
}

/**
 * 等到 `feedback.md` 出现预期投影后再返回全文。
 *
 * JSON 与 MD 是两次独立的原子写（`feedback-store.ts` 先写 JSON 再投影 MD），
 * 落盘断言刚通过时 MD 可能还停在上一次投影。这里只等投影追平，不改变任何断言口径；
 * 超时直接失败，不吞掉「MD 永远没更新」这类真实缺陷。
 */
async function waitForMarkdown(reviewDir: string, expected: RegExp): Promise<string> {
  const file = path.join(reviewDir, 'feedback.md');
  const deadline = Date.now() + 10000;
  for (;;) {
    const md = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (expected.test(md)) return md;
    if (Date.now() > deadline) {
      assert.fail(`feedback.md 未在 10s 内出现 ${expected}；当前内容：\n${md}`);
    }
    await e.page.waitForTimeout(100);
  }
}

// ---------------------------------------------------------------- L08-01 CLI 与两幕

test('L08-01 真实 CLI 打开示例：回环地址、两幕可跳转、/api/health 可用、写入面隔离', async () => {
  assert.match(e.server.url, /^http:\/\/127\.0\.0\.1:\d+$/);

  const health = await apiJson('/api/health');
  assert.equal(health.ok, true);

  await gotoFrame(ACT1_FRAME);
  assert.equal(await currentFrame(e), ACT1_FRAME);
  await gotoFrame(ACT2_FRAME);
  assert.equal(await currentFrame(e), ACT2_FRAME);

  // R11-SEQ-03：旧镜头色带退役，改为原生序列块（键后缀匹配隐式 `<AbsoluteFill>` 父链）。
  const blocks = await e.page.$$eval('[data-testid=timeline-sequence]', (nodes) =>
    nodes.map((n) => n.getAttribute('data-sequence-key') ?? ''),
  );
  assert.ok(blocks.some((k) => k.endsWith('Act1-深海浮游#0')), `缺第一幕序列块：${JSON.stringify(blocks)}`);
  assert.ok(blocks.some((k) => k.endsWith('Act2-机械剖面#0')), `缺第二幕序列块：${JSON.stringify(blocks)}`);
  assert.equal(await e.page.locator('.timeline__shot').count(), 0, '旧镜头色带应已退役');

  assert.notEqual(path.resolve(e.reviewDir), path.resolve(path.join(EXAMPLE, 'review')));
});

// ---------------------------------------------------------------- L08-02 交接 → 修复 → 验证冻结

test('L08-02 第一幕：建意见 → 交接 → 标已修 → 验证通过 → 冻结', async () => {
  await gotoFrame(ACT1_FRAME);
  await pickAt(AT.act1Beacon);
  await saveNote('第一幕 交接后冻结');

  const created = diskNote('第一幕 交接后冻结');
  assert.equal(created.status, 'open');
  assert.match(created.frameAnchor.shotId, /^seq:.*Act1-深海浮游#0$/);
  assert.equal(created.frameAnchor.absoluteFrame, ACT1_FRAME);
  const anchorBefore = JSON.stringify(created.frameAnchor);

  await clickNoteAction(
    '第一幕 交接后冻结',
    'note-handoff',
    (n) => n.handoff != null,
    'UI 交接未落盘',
  );
  const handed = diskNote('第一幕 交接后冻结');
  assert.equal(handed.status, 'open', '交接不应改变状态');

  await clickNoteButton('第一幕 交接后冻结', /已修/, (n) => n.status === 'fixed', '标已修未落盘');

  await clickNoteButton(
    '第一幕 交接后冻结',
    /已验证/,
    (n) => n.status === 'verified',
    '验证未落盘',
  );
  const verified = diskNote('第一幕 交接后冻结');
  assert.equal(verified.status, 'verified');
  assert.ok(verified.verifiedAt);
  assert.equal(JSON.stringify(verified.frameAnchor), anchorBefore, '验证改动了锚点');

  // JSON 与 MD 是两次独立的原子写：JSON 落盘后 MD 紧随其后。
  // 这里等 MD 投影追上最新状态，再断言内容；不断言任何放宽条件。
  const md = await waitForMarkdown(e.reviewDir, /状态：verified/);
  assert.match(md, /第一幕 交接后冻结/);
});

// ---------------------------------------------------------------- L08-03 冲突意见显式替代

test('L08-03 第二幕：同元素两条独立意见共存 → 显式替代后只有后一条进入待办', async () => {
  await gotoFrame(ACT2_FRAME);
  await pickAt(AT.act2Gear);
  await saveNote('第二幕 旧意见');

  await gotoFrame(ACT2_FRAME);
  await pickAt(AT.act2Gear);
  await saveNote('第二幕 冲突新意见');

  const oldNote = diskNote('第二幕 旧意见');
  const newNote = diskNote('第二幕 冲突新意见');
  assert.notEqual(oldNote.id, newNote.id, '同元素两条意见必须各有 ID');
  assert.equal(oldNote.status, 'open');
  assert.equal(newNote.status, 'open');
  assert.equal(oldNote.supersededBy ?? null, null, '创建时不得自动替代');

  // 替代：在旧意见上选中接替目标，再点「替代」（真实 select + 真实点击）。
  await showAll();
  const item = noteItem('第二幕 旧意见');
  await item.locator('[data-testid=note-supersede-target]').selectOption(newNote.id);
  await item.locator('[data-testid=note-supersede]').click();
  await e.page.waitForTimeout(900);

  const replaced = diskNote('第二幕 旧意见');
  const successor = diskNote('第二幕 冲突新意见');
  assert.equal(replaced.status, 'superseded', 'UI 替代后旧项状态未变');
  assert.equal(replaced.supersededBy, successor.id);
  assert.equal(successor.supersedes, replaced.id);

  const handoffMd = await fetch(`${e.server.url}/api/feedback/handoff.md`).then((r) => r.text());
  assert.ok(handoffMd.includes('第二幕 冲突新意见'), '待办缺接替方');
  assert.ok(!handoffMd.includes('第二幕 旧意见'), '待办仍含被替代意见');

  const history = await apiJson('/api/feedback?view=history');
  const inHistory = history.notes.find((n: any) => n.id === replaced.id);
  assert.ok(inHistory, '历史中查不到被替代意见');
  assert.equal(inHistory.status, 'superseded');
});

// ---------------------------------------------------------------- L08-04 撤回与删除

test('L08-04 已交接撤回保留记录；新版本未交接误建可删除', async () => {
  await gotoFrame(150);
  await saveNote('第二幕 撤回对象');
  await clickNoteAction(
    '第二幕 撤回对象',
    'note-handoff',
    (n) => n.handoff != null,
    'UI 交接未落盘',
  );

  await clickNoteAction(
    '第二幕 撤回对象',
    'note-withdraw',
    (n) => n.status === 'withdrawn',
    'UI 撤回未落盘',
  );
  const withdrawn = diskNote('第二幕 撤回对象');
  assert.equal(withdrawn.status, 'withdrawn');
  assert.ok(withdrawn.withdrawnAt);

  const todo = await apiJson('/api/feedback?view=todo');
  assert.ok(!todo.notes.some((n: any) => n.id === withdrawn.id), '已撤回意见仍在待办');

  await gotoFrame(210);
  await saveNote('第二幕 误建待删');
  const doomed = diskNote('第二幕 误建待删');
  await showAll();
  await noteItem('第二幕 误建待删').locator('button', {hasText: /删除/}).first().click();
  const deadline = Date.now() + 15000;
  while (readNotes(e.reviewDir).some((n) => n.id === doomed.id)) {
    if (Date.now() > deadline) assert.fail('未交接误建意见未删除');
    await e.page.waitForTimeout(150);
  }
});

// ---------------------------------------------------------------- L08-05 复发

test('L08-05 已验证意见复发：新 ID 关联原 ID，待办只含新问题，两幕锚定互不干扰', async () => {
  const original = diskNote('第一幕 交接后冻结');
  assert.equal(original.status, 'verified');

  await gotoFrame(ACT1_FRAME);
  await pickAt(AT.act1Beacon);
  // 复发关联：在新建区选择已验证的原意见。
  const recurrence = e.page.locator('[data-testid=note-recurrence]');
  await recurrence.waitFor({timeout: 10000});
  await recurrence.selectOption(original.id);
  await saveNote('第一幕 复发问题');

  const created = diskNote('第一幕 复发问题');
  assert.notEqual(created.id, original.id, '复发必须使用新 ID');
  assert.equal(created.recurrenceOf, original.id, '复发未关联原已验证意见');
  assert.equal(created.status, 'open');

  const todo = await apiJson('/api/feedback?view=todo');
  assert.ok(todo.notes.some((n: any) => n.id === created.id), '待办缺复发问题');
  assert.ok(!todo.notes.some((n: any) => n.id === original.id), '已验证原意见仍在待办');

  const disk = readNotes(e.reviewDir);
  const act1 = disk.filter((n) => /^seq:.*Act1-深海浮游#0$/.test(n.frameAnchor.shotId));
  const act2 = disk.filter((n) => /^seq:.*Act2-机械剖面#0$/.test(n.frameAnchor.shotId));
  assert.ok(act1.length > 0 && act2.length > 0);
  assert.ok(act1.every((n) => n.frameAnchor.absoluteFrame < ACT2_START));
  assert.ok(act2.every((n) => n.frameAnchor.absoluteFrame >= ACT2_START));
});

// ---------------------------------------------------------------- 横切

test('L08 全程：feedback.json 合法、MD 由 JSON 派生、无 console error', async () => {
  const raw = fs.readFileSync(path.join(e.reviewDir, 'feedback.json'), 'utf8');
  const notes = JSON.parse(raw) as any[];
  assert.ok(Array.isArray(notes));

  const md = fs.readFileSync(path.join(e.reviewDir, 'feedback.md'), 'utf8');
  for (const note of notes) {
    assert.ok(md.includes(note.id), `MD 缺记录 ${note.id}`);
  }

  assert.deepEqual(e.errors, []);
});
