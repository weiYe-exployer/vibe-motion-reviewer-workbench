/** R11-SEQ-01/02 原生序列树 E2E（S-E01…S-E14）。
 *
 * 夹具 `test/fixtures/sequences` 的 `Seq-Nested`：3 层嵌套 + `<Series>` +
 * `showInTimeline={false}` + 1 帧序列 + 条件渲染序列 + `playbackRate=2` + `trimBefore`。
 *
 * 基线（v0.3.0）预期红：`outline-sequence` / `breadcrumb-path` / `sequence-scan`
 * 全部不存在，用例在 `openOutlineTab` 或首次 `waitForSelector` 处给出可读失败。
 *
 * 交互只用真实鼠标与键盘；扫描完成后再断言（§10.5），不依赖时序运气。
 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  openSeqE2E,
  closeSeqE2E,
  resetNotes,
  openOutlineTab,
  outlineKeys,
  outlineRow,
  currentOutlineKeys,
  waitWorkbench,
  gotoFrame,
  currentFrame,
  readNotes,
  saveFrameNote,
  enablePicking,
  clickAt,
  AT,
  NESTED,
  VISIBLE_KEYS,
  type SeqE2E,
} from './sequence-helpers.ts';

let e: SeqE2E;

before(async () => {
  e = await openSeqE2E('tree', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeSeqE2E(e);
});

beforeEach(async () => {
  await resetNotes(e);
});

const sel = (testid: string) => `[data-testid=${testid}]`;

async function textOf(selector: string): Promise<string> {
  return ((await e.page.textContent(selector)) ?? '').trim();
}

// ---------------------------------------------------------------- S-E01 扫描

test('S-E01 扫描遮罩：切换合成时出现 [data-testid=sequence-scan]，结束后消失', async () => {
  // 先切到另一个合成再切回来，制造一次新的扫描。
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Plain');
  await e.page.waitForTimeout(200);
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Nested');

  // 扫描遮罩文案必须含进度「正在扫描序列」。
  const mask = e.page.locator(sel('sequence-scan'));
  try {
    await mask.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=sequence-scan]：扫描遮罩尚未实现（R11-SEQ-01）');
  }
  assert.match((await mask.textContent()) ?? '', /正在扫描序列/);
  await mask.waitFor({state: 'detached', timeout: 30000});
});

test('S-E02 扫描可跳过：点 sequence-scan-skip 立即结束扫描，界面可用', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Plain');
  await e.page.waitForTimeout(200);
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Nested');

  const skip = e.page.locator(sel('sequence-scan-skip'));
  try {
    await skip.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=sequence-scan-skip]：跳过按钮尚未实现');
  }
  await skip.click();
  await e.page.waitForSelector(sel('sequence-scan'), {state: 'detached', timeout: 5000});

  // 跳过后界面仍可用：播控与点选不因扫描未完成而禁用。
  assert.equal(await e.page.isDisabled(sel('btn-play')), false);
  await openOutlineTab(e.page);
  assert.ok((await outlineKeys(e.page)).length >= 0, '大纲应可渲染');
});

// ---------------------------------------------------------------- S-E03 完整树

test('S-E03 扫描完成后大纲出现全部可见序列（含 1 帧、条件渲染、Series 段）', async () => {
  await openOutlineTab(e.page);
  const keys = await outlineKeys(e.page);
  assert.deepEqual(
    [...keys].sort(),
    [...VISIBLE_KEYS].sort(),
    `大纲结构键不符：${JSON.stringify(keys)}`,
  );
});

test('S-E03b 隐藏节点自身不出现，其子节点上移到顶层', async () => {
  await openOutlineTab(e.page);
  const keys = await outlineKeys(e.page);
  assert.ok(!keys.includes('Hidden#0'), `隐藏节点不得出现在大纲：${JSON.stringify(keys)}`);
  assert.ok(keys.includes('Hidden#0/HiddenChild#0'), '隐藏节点的子节点必须上移显示');
  const row = outlineRow(e.page, 'Hidden#0/HiddenChild#0');
  assert.equal(await row.getAttribute('data-depth'), '0', '压平后层级应为 0');
});

test('S-E04 层级与源码一致：data-depth 按可见祖先计算', async () => {
  await openOutlineTab(e.page);
  const depthOf = async (key: string) =>
    Number(await outlineRow(e.page, key).getAttribute('data-depth'));
  assert.equal(await depthOf('Act1#0'), 0);
  assert.equal(await depthOf('Act1#0/Scene#0'), 1);
  assert.equal(await depthOf('Act1#0/Scene#0/Beat#0'), 2);
  assert.equal(await depthOf('Acts#0'), 0);
  assert.equal(await depthOf('Acts#0/ShotA#0'), 1);
});

test('S-E05 帧范围：闭区间 absFrom–(absFrom+absDuration-1)', async () => {
  await openOutlineTab(e.page);
  const rangeOf = async (key: string) =>
    ((await outlineRow(e.page, key).locator('.outline__range').textContent()) ?? '').trim();
  assert.equal(await rangeOf('Act1#0'), '0–119');
  assert.equal(await rangeOf('Act1#0/Scene#0'), '20–79');
  assert.equal(await rangeOf('Act1#0/Scene#0/Beat#0'), '30–30', '1 帧序列区间是单帧');
  // Fast: from=130, durationInFrames=50, playbackRate=2。
  // `TSequence.duration` 是**父时钟长度** = 50，绝对窗口 [130, 155)，闭区间 130–154。
  assert.equal(await rangeOf('Fast#0'), '130–154', 'rate=2 的父时钟窗口');
  assert.equal(await rangeOf('Trimmed#0'), '190–249');
  assert.equal(await rangeOf('Acts#0/ShotA#0'), '300–339');
  assert.equal(await rangeOf('Acts#0/ShotB#0'), '340–399');
  assert.equal(await rangeOf('Conditional#0'), '420–439');
});

test('S-E06 显示名：结构键里的名字原样展示，空名回退「未命名序列」', async () => {
  await openOutlineTab(e.page);
  const labelOf = async (key: string) =>
    ((await outlineRow(e.page, key).locator('.outline__label').textContent()) ?? '').trim();
  assert.equal(await labelOf('Act1#0'), 'Act1');
  assert.equal(await labelOf('Acts#0/ShotA#0'), 'ShotA');
  assert.equal(await labelOf('Acts#0/ShotB#0'), 'ShotB');
});

// ---------------------------------------------------------------- S-E07 点击跳转

test('S-E07 点大纲序列行：seekTo(absFrom) 并暂停', async () => {
  await openOutlineTab(e.page);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(300);
  await outlineRow(e.page, 'Acts#0/ShotB#0').click();
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 340, '点 ShotB 应跳到起帧 340');
  assert.equal((await e.page.textContent(sel('btn-play')))?.trim(), '播放', '跳转后应暂停');

  await outlineRow(e.page, 'Act1#0/Scene#0/Beat#0').click();
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 30, '点 1 帧序列应跳到 30');
});

// ---------------------------------------------------------------- S-E08 实时高亮

test('S-E08 实时高亮：命中路径每一层都高亮，最内层额外标记', async () => {
  await openOutlineTab(e.page);
  await gotoFrame(e, 30); // Act1/Scene/Beat（Beat 只有 1 帧 [30,31)）
  await e.page.waitForTimeout(300);

  const current = await currentOutlineKeys(e.page);
  assert.deepEqual(
    current.sort(),
    ['Act1#0', 'Act1#0/Scene#0', 'Act1#0/Scene#0/Beat#0'].sort(),
    `命中路径高亮不符：${JSON.stringify(current)}`,
  );
  assert.equal(
    await outlineRow(e.page, 'Act1#0/Scene#0/Beat#0').getAttribute('data-current-innermost'),
    'true',
    '最内层应额外标记',
  );

  // 序列间隙（帧 100 在 Act1 内但没有更深的叶序列覆盖）只高亮 Act1。
  await gotoFrame(e, 100);
  await e.page.waitForTimeout(300);
  assert.deepEqual(await currentOutlineKeys(e.page), ['Act1#0']);
});

// ---------------------------------------------------------------- S-E09 搜索

test('S-E09 大纲搜索：匹配名称与结构键，命中节点保留祖先链', async () => {
  await openOutlineTab(e.page);
  await e.page.fill(sel('nav-search'), 'ShotB');
  await e.page.waitForTimeout(300);
  const visible = await e.page.$$eval('[data-testid=outline-sequence]', (nodes) =>
    nodes
      .filter((n) => (n as HTMLElement).offsetParent !== null)
      .map((n) => n.getAttribute('data-sequence-key')),
  );
  assert.deepEqual(visible.sort(), ['Acts#0', 'Acts#0/ShotB#0'].sort(), `搜索结果：${JSON.stringify(visible)}`);

  // 结构键匹配：搜索 `Scene#0` 只留下 Scene 及其祖先。
  await e.page.fill(sel('nav-search'), 'Scene#0');
  await e.page.waitForTimeout(300);
  const byKey = await e.page.$$eval('[data-testid=outline-sequence]', (nodes) =>
    nodes
      .filter((n) => (n as HTMLElement).offsetParent !== null)
      .map((n) => n.getAttribute('data-sequence-key')),
  );
  assert.ok(byKey.includes('Act1#0/Scene#0'), `结构键搜索未命中：${JSON.stringify(byKey)}`);

  await e.page.fill(sel('nav-search'), '');
  await e.page.waitForTimeout(300);
});

// ---------------------------------------------------------------- S-E10 面包屑

test('S-E10 面包屑路径：嵌套显示 A / B / C，间隙显示 —', async () => {
  await gotoFrame(e, 30); // Beat 只有 1 帧 [30,31)
  await e.page.waitForTimeout(300);
  const crumb = e.page.locator(sel('breadcrumb-path'));
  try {
    await crumb.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=breadcrumb-path]：序列面包屑尚未实现（R11-SEQ-02）');
  }
  assert.equal((await crumb.textContent())?.trim(), 'Act1 / Scene / Beat');
  assert.equal(await crumb.getAttribute('data-path'), 'Act1#0/Scene#0/Beat#0');

  // 间隙（帧 180，所有序列都结束）
  await gotoFrame(e, 180);
  await e.page.waitForTimeout(300);
  assert.equal((await crumb.textContent())?.trim(), '—');

  // 保留既有面包屑段
  assert.match(await textOf(sel('breadcrumb-composition')), /Seq-Nested/);
  assert.equal(await textOf(sel('breadcrumb-aspect')), '16:9');
  assert.match(await textOf(sel('breadcrumb-size')), /1920×1080/);
});

test('S-E10b 退役的 breadcrumb-act / breadcrumb-shot 不再渲染', async () => {
  assert.equal(await e.page.locator(sel('breadcrumb-act')).count(), 0);
  assert.equal(await e.page.locator(sel('breadcrumb-shot')).count(), 0);
});

// ---------------------------------------------------------------- S-E11 组/段跳转

test('S-E11 上一组/下一组：顶层序列边界', async () => {
  await gotoFrame(e, 0);
  assert.equal(await e.page.isDisabled(sel('btn-prev-act')), true, '首组起点上一组禁用');
  await e.page.click(sel('btn-next-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 130, '下一组应是 Fast 起点 130');

  await e.page.click(sel('btn-next-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 190);

  await gotoFrame(e, 50);
  await e.page.click(sel('btn-prev-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 0, '组内回本组起点');

  // 顶层组阶梯：Act1 0 / Fast 130 / Trimmed 190 / HiddenChild 265 / Acts 300 / Conditional 420。
  await gotoFrame(e, 380);
  assert.equal(await e.page.isDisabled(sel('btn-next-act')), false, '帧 380 仍有下一组 Conditional');
  await e.page.click(sel('btn-next-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 420, '下一组应是 Conditional 起点 420');

  await gotoFrame(e, 420);
  assert.equal(await e.page.isDisabled(sel('btn-next-act')), true, '末组下一组禁用');
});

test('S-E12 上一段/下一段：叶序列阶梯（含 1 帧段与顶层无子序列）', async () => {
  // 叶阶梯（与单测 S-U36/S-U36b 同口径）：Beat 30 / Fast 130 / Trimmed 190 /
  // HiddenChild 265 / ShotA 300 / ShotB 340。顶层没有可见子序列的节点同样是叶。
  await gotoFrame(e, 30);
  assert.equal(await e.page.isDisabled(sel('btn-prev-shot')), true, '首段起点上一段禁用');
  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 130, '下一段应是 Fast 起点 130');

  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 190, '再下一段应是 Trimmed 起点 190');

  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 265, '1 帧段之后是 HiddenChild 起点 265');

  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 300, '下一段是 ShotA 起点 300');

  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 340, '下一段是 ShotB 起点 340');

  // 末段是 Conditional [420,440)：340 之后还有 420，420 才是末段。
  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 420, '末段是 Conditional 起点 420');

  await gotoFrame(e, 420);
  assert.equal(await e.page.isDisabled(sel('btn-next-shot')), true, '末段下一段禁用');
});

test('S-E13 无序列合成：四个跳转禁用且 title 说明原因', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Plain');
  await e.page.waitForTimeout(500);
  for (const id of ['btn-prev-act', 'btn-next-act', 'btn-prev-shot', 'btn-next-shot']) {
    assert.equal(await e.page.isDisabled(sel(id)), true, `${id} 零序列时应禁用`);
    const title = (await e.page.getAttribute(sel(id), 'title')) ?? '';
    assert.match(title, /没有序列|无序列/, `${id} title 未说明原因：${title}`);
  }
});

// ---------------------------------------------------------------- S-E14 零序列空态 + 零 error

test('S-E14 零序列空态：outline-empty[data-reason=no-sequences]，且不出现 timeline.json 字样', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Seq-Plain');
  await e.page.waitForTimeout(500);
  await openOutlineTab(e.page);

  const empty = e.page.locator(sel('outline-empty'));
  await empty.waitFor({state: 'visible', timeout: 5000});
  assert.equal(await empty.getAttribute('data-reason'), 'no-sequences');
  const text = (await empty.textContent()) ?? '';
  assert.match(text, /没有.*Sequence|按整片审阅/);
  assert.doesNotMatch(text, /timeline\.json/, '不得再出现「无 timeline.json」字样（R11-SEQ-05）');
});

test('S-E15 原生锚点：新建意见写入 seq:<key>、actId=null、相对帧 = abs - absFrom', async () => {
  await gotoFrame(e, 30); // Beat 只有 1 帧 [30,31)，35 帧时它已不可见
  await enablePicking(e.page);
  await clickAt(e, AT.beat.x, AT.beat.y);
  await saveFrameNote(e, 'Beat 内元素意见');

  const note = readNotes(e.reviewDir).find((n) => n.text === 'Beat 内元素意见');
  assert.ok(note, '意见未落盘');
  assert.equal(note.frameAnchor.shotId, 'seq:Act1#0/Scene#0/Beat#0');
  assert.equal(note.frameAnchor.absoluteFrame, 30);
  assert.equal(note.frameAnchor.shotRelativeFrame, 0, '30 - 30 = 0');
  assert.equal(note.frameAnchor.actId, null);
  assert.equal(note.frameAnchor.actRelativeFrame, null);
});

test('S-E16 无命中：序列间隙写合成级哨兵锚（shotId = compositionId）', async () => {
  await gotoFrame(e, 180); // 所有序列都结束
  await saveFrameNote(e, '间隙整帧意见');

  const note = readNotes(e.reviewDir).find((n) => n.text === '间隙整帧意见');
  assert.ok(note, '意见未落盘');
  assert.equal(note.frameAnchor.shotId, NESTED.id);
  assert.equal(note.frameAnchor.absoluteFrame, 180);
  assert.equal(note.frameAnchor.shotRelativeFrame, 180);
});

test('S-E18 页面刷新后结构键不变、序列行数量稳定（§15-4）', async () => {
  await openOutlineTab(e.page);
  const before = (await outlineKeys(e.page)).sort();
  assert.ok(before.length > 0, '前置：刷新前应有序列行');

  await e.page.reload({waitUntil: 'load'});
  await waitWorkbench(e.page);
  await openOutlineTab(e.page);
  const after = (await outlineKeys(e.page)).sort();

  assert.deepEqual(after, before, '刷新后结构键必须稳定（不得随随机 id 变化）');
  assert.equal(after.length, before.length, '刷新后序列行数量应稳定');
});

test('S-E19 大纲折叠/展开与意见角标（§15-5）', async () => {
  await openOutlineTab(e.page);

  // 折叠：Act1 有可见子节点，点它的 caret 后子行隐藏。
  const act1 = outlineRow(e.page, 'Act1#0');
  const childBefore = await outlineRow(e.page, 'Act1#0/Scene#0').isVisible();
  assert.equal(childBefore, true, '前置：子行默认可见');
  await act1.locator('[data-testid=outline-caret]').click();
  await e.page.waitForTimeout(250);
  assert.equal(await outlineRow(e.page, 'Act1#0/Scene#0').isVisible(), false, '折叠后子行应隐藏');
  await act1.locator('[data-testid=outline-caret]').click();
  await e.page.waitForTimeout(250);
  assert.equal(await outlineRow(e.page, 'Act1#0/Scene#0').isVisible(), true, '展开后子行应恢复');

  // 角标：在 Beat [30,31) 建一条意见后，Beat 行显示 open/all = 1/1。
  await gotoFrame(e, 30);
  await saveFrameNote(e, 'Beat 角标意见');
  await openOutlineTab(e.page);
  const count = outlineRow(e.page, 'Act1#0/Scene#0/Beat#0').locator('[data-testid=outline-count]');
  await count.waitFor({state: 'visible', timeout: 5000});
  assert.equal((await count.textContent())?.trim(), '1/1', 'Beat 行角标应为 1/1');

  // 角标按**结构键**统计（设计 §4.1「意见角标 open/all」），不向祖先累计：
  // 该意见锚在 Beat#0，因此 Act1#0 自己没有角标。
  assert.equal(
    await outlineRow(e.page, 'Act1#0').locator('[data-testid=outline-count]').count(),
    0,
    '祖先行不应累计子序列的意见角标',
  );
});

test('S-E17 全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
