/** R10-NAV 左侧导航 / 面包屑 / 跳幕跳镜 / 双轨 / 镜头过滤 E2E（N-E01…N-E32）。
 *
 * 夹具 `test/fixtures/aspect-nav`，时间轴见同目录 `timeline.json`：
 * 幕 1 `[0,90)`（label 开场）、幕 2 `[90,300)`；镜头 S1 `[0,60)`、S2 `[60,90)`、
 * S3 `[90,210)`、S4 `[210,250)`、X1 `[250,270)`（`actId: null`），270–299 为镜头外空隙。
 *
 * 基线（v0.2.0）预期红：`[data-testid=nav]` 等新增节点全部不存在，
 * 用例在 `requireNav` 处给出可读失败（而不是 Playwright 超时堆栈）。
 * 既有 DOM 契约（`composition-select` / `timeline-track` / `.timeline__mark`）的保护性
 * 断言（N-E24、N-E25、N-E26）在基线上应通过，用来证明新增导航没有抢走旧交互。
 */

import test, {after, before, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {
  openNavE2E,
  closeNavE2E,
  resetNotes,
  requireNav,
  gotoFrame,
  selectComposition,
  saveFrameNote,
  currentFrame,
  readNotes,
  MAIN,
  type NavE2E,
} from './nav-helpers.ts';

let e: NavE2E;

before(async () => {
  e = await openNavE2E('nav', {viewport: {width: 1440, height: 900}});
});

after(async () => {
  if (e) await closeNavE2E(e);
});

beforeEach(async () => {
  await resetNotes(e);
});

const sel = (testid: string) => `[data-testid=${testid}]`;

/** 「仅看当前镜头」勾选框；带 5s 可见等待，基线缺失时快速失败而不是空转 30s。 */
async function onlyShotFilter() {
  const locator = e.page.locator(sel('note-only-shot'));
  try {
    await locator.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=note-only-shot]：「仅看当前镜头」过滤尚未实现（R10-NAV-06）');
  }
  return locator;
}

async function textOf(testid: string): Promise<string> {
  return ((await e.page.textContent(sel(testid))) ?? '').trim();
}

async function openTab(tab: 'compositions' | 'outline'): Promise<void> {
  await requireNav(e.page);
  await e.page.click(sel(`nav-tab-${tab}`));
  await e.page.waitForTimeout(250);
}

// ---------------------------------------------------------------- N-E01 折叠

test('N-E01 导航可折叠/展开，折叠不改变帧与意见数量', async () => {
  await requireNav(e.page);
  await e.page.fill('[data-testid=note-text]', '折叠前意见');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(700);
  const frameBefore = await currentFrame(e.page);
  const notesBefore = await e.page.locator('[data-testid=note-item]').count();

  assert.equal(await e.page.getAttribute(sel('nav-toggle'), 'aria-expanded'), 'true');
  await e.page.click(sel('nav-toggle'));
  await e.page.waitForTimeout(250);

  assert.equal(await e.page.getAttribute(sel('nav'), 'data-collapsed'), 'true');
  assert.equal(await e.page.locator(sel('nav')).isVisible(), false, '折叠后导航应不可见');
  assert.equal(await e.page.getAttribute(sel('nav-toggle'), 'aria-expanded'), 'false');
  assert.equal(await currentFrame(e.page), frameBefore, '折叠改变了帧');
  assert.equal(await e.page.locator('[data-testid=note-item]').count(), notesBefore);

  await e.page.click(sel('nav-toggle'));
  await e.page.waitForTimeout(250);
  assert.equal(await e.page.getAttribute(sel('nav'), 'data-collapsed'), 'false');
  assert.ok(await e.page.locator(sel('nav')).isVisible());
});

// ---------------------------------------------------------------- N-E02 双 Tab

test('N-E02 双 Tab 切换：默认目录、切到大纲再切回', async () => {
  await requireNav(e.page);
  assert.equal(await e.page.getAttribute(sel('nav-tab-compositions'), 'aria-selected'), 'true');
  assert.equal(await e.page.getAttribute(sel('nav-tab-outline'), 'aria-selected'), 'false');

  await e.page.click(sel('nav-tab-outline'));
  await e.page.waitForTimeout(250);
  assert.equal(await e.page.getAttribute(sel('nav-tab-outline'), 'aria-selected'), 'true');
  assert.equal(await e.page.getAttribute(sel('nav-tab-compositions'), 'aria-selected'), 'false');

  await e.page.click(sel('nav-tab-compositions'));
  await e.page.waitForTimeout(250);
  assert.equal(await e.page.getAttribute(sel('nav-tab-compositions'), 'aria-selected'), 'true');
});

// ---------------------------------------------------------------- N-E03/N-E04 目录树

test('N-E03 目录树多级嵌套：Vertical 与 Vertical/Social，方图位于 Social 下', async () => {
  await requireNav(e.page);
  await e.page.waitForSelector(`${sel('nav-folder')}[data-folder-path="Vertical"]`, {timeout: 5000});
  await e.page.waitForSelector(
    `${sel('nav-folder')}[data-folder-path="Vertical/Social"]`,
    {timeout: 5000},
  );

  const social = e.page.locator(`${sel('nav-folder')}[data-folder-path="Vertical/Social"]`);
  const squareInside = await social.locator(`${sel('nav-composition')}[data-composition-id="Nav-Square-1x1"]`).count();
  assert.equal(squareInside, 1, 'Nav-Square-1x1 不在 Vertical/Social 下');
});

test('N-E04 目录排序：同级 folder 在合成之前，同级按名称 localeCompare(numeric)', async () => {
  await requireNav(e.page);
  // 展开全部 folder，保证渲染顺序可观察
  const toggles = e.page.locator(sel('nav-folder-toggle'));
  const count = await toggles.count();
  for (let i = 0; i < count; i++) {
    const toggle = toggles.nth(i);
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
      await toggle.click();
      await e.page.waitForTimeout(120);
    }
  }

  // 设计 §4.3 的排序规则是「**同级内**先 folder、后合成」，不是全局扁平文档序：
  // 多级嵌套时，子 folder 内的合成必然夹在其它 folder 行之间（N-E03 已固定该结构）。
  // 因此逐个作用域（根级 + 每个 folder 的直接子级）分别校验。
  const scopes = await e.page.evaluate(() => {
    const nav = document.querySelector('[data-testid=nav]');
    const tree = nav?.querySelector('.nav__tree');
    if (!tree) return null;
    const directComps = (li: Element): string[] =>
      Array.from(li.querySelectorAll(':scope > .nav__children > li > [data-testid=nav-composition]')).map(
        (n) => n.getAttribute('data-composition-id') ?? '',
      );
    const root: {kind: 'folder' | 'composition'; key: string}[] = [];
    const folders: Array<{path: string; compositions: string[]}> = [];
    for (const li of Array.from(tree.children)) {
      const tid = li.getAttribute('data-testid');
      if (tid === 'nav-folder') {
        const path = li.getAttribute('data-folder-path') ?? '';
        root.push({kind: 'folder', key: path});
        folders.push({path, compositions: directComps(li)});
      } else if (li.querySelector(':scope > [data-testid=nav-composition]')) {
        const id = li.querySelector(':scope > [data-testid=nav-composition]')!.getAttribute('data-composition-id') ?? '';
        root.push({kind: 'composition', key: id});
      }
    }
    return {root, folders};
  });
  assert.ok(scopes, '未找到 .nav__tree');

  // 根级：所有 folder 行必须排在任何根级合成之前
  const firstRootComp = scopes!.root.findIndex((x) => x.kind === 'composition');
  const lastRootFolder = scopes!.root.map((x) => x.kind === 'folder').lastIndexOf(true);
  assert.ok(firstRootComp >= 0, `没有根级合成节点：${JSON.stringify(scopes!.root)}`);
  assert.ok(
    lastRootFolder < firstRootComp,
    `根级 folder 必须排在根级合成之前：${JSON.stringify(scopes!.root)}`,
  );

  // 根级合成按 localeCompare(numeric) 排序
  const rootOrder = scopes!.root.filter((x) => x.kind === 'composition').map((x) => x.key);
  assert.deepEqual(
    rootOrder,
    ['Nav-Classic-4x3', 'Nav-Main-16x9', 'Scene-Nav-Intro'],
    `根级合成顺序不符：${JSON.stringify(rootOrder)}`,
  );

  // 每个 folder 的直接子合成按 localeCompare(numeric) 排序（同名稳定）
  const collator = new Intl.Collator('zh-Hans-CN', {numeric: true});
  for (const folder of scopes!.folders) {
    const expected = [...folder.compositions].sort((a, b) => collator.compare(a, b));
    assert.deepEqual(
      folder.compositions,
      expected,
      `folder ${folder.path} 内合成顺序不符：${JSON.stringify(folder.compositions)}`,
    );
  }
});

// ---------------------------------------------------------------- N-E05/N-E06 搜索

test('N-E05 目录搜索：只过滤合成并保留祖先；无结果显示 nav-empty', async () => {
  await requireNav(e.page);
  await e.page.fill(sel('nav-search'), 'portrait');
  await e.page.waitForTimeout(300);

  const visibleComps = await e.page.$$eval(sel('nav-composition'), (nodes) =>
    nodes
      .filter((n) => (n as HTMLElement).offsetParent !== null)
      .map((n) => n.getAttribute('data-composition-id')),
  );
  assert.deepEqual(visibleComps, ['Nav-Portrait-9x16'], `搜索结果：${JSON.stringify(visibleComps)}`);
  const vertical = e.page.locator(`${sel('nav-folder')}[data-folder-path="Vertical"]`);
  assert.ok(await vertical.isVisible(), '命中合成的祖先 folder 必须可见');
  assert.equal(await vertical.getAttribute('data-expanded'), 'true', '命中时祖先必须展开');

  await e.page.fill(sel('nav-search'), 'zzz');
  await e.page.waitForTimeout(300);
  assert.ok(await e.page.locator(sel('nav-empty')).isVisible(), '无结果时应显示 nav-empty');

  await e.page.fill(sel('nav-search'), '');
  await e.page.waitForTimeout(300);
});

test('N-E06 搜索清空后恢复用户手动折叠状态', async () => {
  await requireNav(e.page);
  const vertical = e.page.locator(`${sel('nav-folder')}[data-folder-path="Vertical"]`);
  const toggle = vertical.locator(sel('nav-folder-toggle'));
  if ((await toggle.getAttribute('aria-expanded')) === 'true') {
    await toggle.click();
    await e.page.waitForTimeout(200);
  }
  assert.equal(await vertical.getAttribute('data-expanded'), 'false');

  await e.page.fill(sel('nav-search'), 'square');
  await e.page.waitForTimeout(300);
  assert.equal(await vertical.getAttribute('data-expanded'), 'true', '搜索时必须强制展开');

  await e.page.fill(sel('nav-search'), '');
  await e.page.waitForTimeout(300);
  assert.equal(await vertical.getAttribute('data-expanded'), 'false', '清空搜索后应恢复手动折叠');
});

// ---------------------------------------------------------------- N-E07 徽章

test('N-E07 画幅徽章：1:1 / 9:16 / 21:9 / 4:3 / 16:9 与非法 —', async () => {
  await requireNav(e.page);
  const toggles = e.page.locator(sel('nav-folder-toggle'));
  const count = await toggles.count();
  for (let i = 0; i < count; i++) {
    const toggle = toggles.nth(i);
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
      await toggle.click();
      await e.page.waitForTimeout(120);
    }
  }

  const badges = await e.page.$$eval(sel('nav-composition'), (nodes) =>
    nodes.map((n) => ({
      id: n.getAttribute('data-composition-id'),
      badge: n.querySelector('[data-testid=nav-aspect-badge]')?.textContent?.trim() ?? null,
    })),
  );
  const byId = new Map(badges.map((b) => [b.id, b.badge]));
  assert.equal(byId.get('Nav-Square-1x1'), '1:1');
  assert.equal(byId.get('Nav-Portrait-9x16'), '9:16');
  assert.equal(byId.get('Nav-Ultra-21x9'), '21:9');
  assert.equal(byId.get('Nav-Classic-4x3'), '4:3');
  assert.equal(byId.get('Nav-Main-16x9'), '16:9');
  assert.equal(byId.get('Scene-Nav-Intro'), '16:9');
});

// ---------------------------------------------------------------- N-E08 底部摘要

test('N-E08 底部摘要：宽高 · 比例 · fps · 时长（帧）', async () => {
  await requireNav(e.page);
  const summary = await textOf('nav-summary');
  assert.match(summary, /1920×1080/);
  assert.match(summary, /16:9/);
  assert.match(summary, /30fps/);
  assert.match(summary, /10\.0s（300f）/);
});

// ---------------------------------------------------------------- N-E09 目录点击切合成

test('N-E09 点导航合成项：select 同步、data-active、舞台比例、帧归零', async () => {
  await requireNav(e.page);
  await gotoFrame(e, 120);
  assert.equal(await currentFrame(e.page), 120, '前置：应先跳到 120 帧');

  const item = e.page.locator(`${sel('nav-composition')}[data-composition-id="Nav-Ultra-21x9"]`);
  if (!(await item.isVisible())) {
    await e.page.click(`${sel('nav-folder')}[data-folder-path="Wide"] ${sel('nav-folder-toggle')}`);
    await e.page.waitForTimeout(200);
  }
  await item.click();
  await e.page.waitForTimeout(900);

  assert.equal(await e.page.inputValue('[data-testid=composition-select]'), 'Nav-Ultra-21x9');
  assert.equal(
    await item.getAttribute('data-active'),
    'true',
    '当前合成项应标记 data-active=true',
  );
  const stage = await e.stage();
  assert.ok(Math.abs(stage.width / stage.height - 2560 / 1080) < 0.02);
  assert.equal(await currentFrame(e.page), 0, '切合成后帧应归零');
});

// ---------------------------------------------------------------- N-E10…N-E13 大纲

test('N-E10 大纲结构：2 个幕 + 末尾未分幕组，幕 1 含 S1/S2', async () => {
  await openTab('outline');
  const acts = await e.page.locator(sel('outline-act')).count();
  assert.equal(acts, 2, `幕节点数 ${acts}`);
  const unassigned = await e.page.locator(sel('outline-unassigned')).count();
  assert.equal(unassigned, 1, '末尾应有 1 个未分幕组');

  const act1 = e.page.locator(`${sel('outline-act')}[data-act-id="1"]`);
  assert.equal(await act1.getAttribute('aria-expanded'), 'true', '当前幕应展开');
  const act1Shots = await act1
    .locator(`${sel('outline-shot')}`)
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-shot-id')));
  assert.deepEqual(act1Shots, ['S1', 'S2']);

  const allShots = await e.page.$$eval(sel('outline-shot'), (nodes) =>
    nodes.map((n) => n.getAttribute('data-shot-id')),
  );
  assert.ok(allShots.includes('X1'), `未分幕镜头 X1 缺失：${JSON.stringify(allShots)}`);
});

test('N-E11 大纲帧范围：闭区间 start–(start+duration-1)', async () => {
  await openTab('outline');
  const rangeOf = async (selector: string) =>
    ((await e.page.textContent(`${selector} .outline__range`)) ?? '').trim();

  assert.equal(await rangeOf(`${sel('outline-act')}[data-act-id="1"]`), '0–89');
  assert.equal(await rangeOf(`${sel('outline-shot')}[data-shot-id="S1"]`), '0–59');
  assert.equal(await rangeOf(`${sel('outline-shot')}[data-shot-id="S2"]`), '60–89');
  assert.equal(await rangeOf(`${sel('outline-shot')}[data-shot-id="X1"]`), '250–269');
});

test('N-E12 大纲 label 回退：幕 1「开场」、幕 2「第 2 幕」、S1「信标」、S2「S2」', async () => {
  await openTab('outline');
  const labelOf = async (selector: string) =>
    ((await e.page.textContent(`${selector} .outline__label`)) ?? '').trim();
  assert.equal(await labelOf(`${sel('outline-act')}[data-act-id="1"]`), '开场');
  assert.equal(await labelOf(`${sel('outline-act')}[data-act-id="2"]`), '第 2 幕');
  assert.equal(await labelOf(`${sel('outline-shot')}[data-shot-id="S1"]`), '信标');
  assert.equal(await labelOf(`${sel('outline-shot')}[data-shot-id="S2"]`), 'S2');
});

test('N-E13 点镜头/幕跳帧：seekTo(start) 并暂停', async () => {
  await openTab('outline');
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(400);
  await e.page.click(`${sel('outline-shot')}[data-shot-id="S3"]`);
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 90, '点 S3 应跳到起帧 90');
  assert.equal(await e.page.textContent('[data-testid=btn-play]'), '播放', '跳转后应处于暂停');

  await e.page.click(`${sel('outline-act')}[data-act-id="2"]`);
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 90, '点幕 2 应跳到起帧 90');
});

test('N-E14 播放时实时高亮随帧更新', async () => {
  await openTab('outline');
  await gotoFrame(e, 0);
  await e.page.click(sel('btn-play'));
  await e.page.waitForFunction(
    () => Number((document.querySelector('[data-testid=frame-readout]')?.textContent ?? '0').trim()) > 62,
    {timeout: 15000},
  );
  await e.page.click(sel('btn-play')); // 暂停
  await e.page.waitForTimeout(300);
  const current = await e.page.$$eval(sel('outline-shot'), (nodes) =>
    nodes.filter((n) => n.getAttribute('data-current') === 'true').map((n) => n.getAttribute('data-shot-id')),
  );
  assert.deepEqual(current, ['S2'], `当前高亮：${JSON.stringify(current)}`);
});

test('N-E15 大纲搜索：命中镜头显示其父幕，命中幕显示全部镜头', async () => {
  await openTab('outline');
  await e.page.fill(sel('nav-search'), 'S3');
  await e.page.waitForTimeout(300);
  const visibleShots = await e.page.$$eval(sel('outline-shot'), (nodes) =>
    nodes.filter((n) => (n as HTMLElement).offsetParent !== null).map((n) => n.getAttribute('data-shot-id')),
  );
  assert.deepEqual(visibleShots, ['S3'], `镜头搜索结果：${JSON.stringify(visibleShots)}`);
  assert.ok(
    await e.page.locator(`${sel('outline-act')}[data-act-id="2"]`).isVisible(),
    '命中镜头的父幕必须可见',
  );

  await e.page.fill(sel('nav-search'), '开场');
  await e.page.waitForTimeout(300);
  const act1Shots = await e.page
    .locator(`${sel('outline-act')}[data-act-id="1"]`)
    .locator(sel('outline-shot'))
    .evaluateAll((nodes) =>
      nodes.filter((n) => (n as HTMLElement).offsetParent !== null).map((n) => n.getAttribute('data-shot-id')),
    );
  assert.deepEqual(act1Shots, ['S1', 'S2'], `命中幕时其全部镜头应可见：${JSON.stringify(act1Shots)}`);

  await e.page.fill(sel('nav-search'), '');
  await e.page.waitForTimeout(300);
});

test('N-E16 无时间轴合成：大纲显示 outline-empty(none) 且无幕节点', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  await openTab('outline');
  const empty = e.page.locator(sel('outline-empty'));
  await empty.waitFor({state: 'visible', timeout: 5000});
  assert.equal(await empty.getAttribute('data-reason'), 'none');
  assert.match((await empty.textContent()) ?? '', /无 timeline\.json/);
  assert.equal(await e.page.locator(sel('outline-act')).count(), 0);
});

// ---------------------------------------------------------------- N-E18 面包屑

test('N-E18 面包屑 5 态：幕/镜头/镜头外/未分幕/无时间轴', async () => {
  await requireNav(e.page);
  const crumb = async () => ({
    act: await textOf('breadcrumb-act'),
    shot: await textOf('breadcrumb-shot'),
    comp: await textOf('breadcrumb-composition'),
    aspect: await textOf('breadcrumb-aspect'),
    size: await textOf('breadcrumb-size'),
  });

  await gotoFrame(e, 0);
  let c = await crumb();
  assert.equal(c.comp, 'Nav-Main-16x9');
  assert.equal(c.aspect, '16:9');
  assert.equal(c.size, '1920×1080');
  assert.equal(c.act, '开场');
  assert.equal(c.shot, '信标');

  await gotoFrame(e, 95);
  c = await crumb();
  assert.equal(c.act, '第 2 幕');
  assert.equal(c.shot, 'S3');

  await gotoFrame(e, 280);
  c = await crumb();
  assert.equal(c.act, '第 2 幕', '幕内但镜头外仍应显示当前幕');
  assert.equal(c.shot, '镜头外');

  await gotoFrame(e, 255);
  c = await crumb();
  assert.equal(c.act, '未分幕');
  assert.equal(c.shot, 'X1');

  await selectComposition(e.page, 'Nav-Portrait-9x16');
  c = await crumb();
  assert.equal(c.act, '无时间轴');
  assert.equal(c.shot, '—');
});

// ---------------------------------------------------------------- N-E19/N-E20/N-E21 跳幕跳镜

test('N-E19 跳幕边界：首帧上一幕禁用、下一幕 90、末幕下一幕禁用、幕内回本幕首', async () => {
  await requireNav(e.page);
  await gotoFrame(e, 0);
  assert.equal(await e.page.isDisabled(sel('btn-prev-act')), true, '首帧上一幕应禁用');
  assert.equal(await e.page.isDisabled(sel('btn-next-act')), false);
  await e.page.click(sel('btn-next-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 90);
  assert.equal(await e.page.isDisabled(sel('btn-next-act')), true, '末幕下一幕应禁用');

  await gotoFrame(e, 45);
  await e.page.click(sel('btn-prev-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 0, '幕内上一幕应回本幕首');
});

test('N-E20 跳镜边界：首帧下一镜 60、空隙 270 上一镜回 X1 起点 250、X1 起点上一镜 210', async () => {
  await requireNav(e.page);
  await gotoFrame(e, 0);
  await e.page.click(sel('btn-next-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 60);

  await gotoFrame(e, 270);
  await e.page.click(sel('btn-prev-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 250, '镜头外上一镜应为 X1 起点 250');

  await gotoFrame(e, 250);
  await e.page.click(sel('btn-prev-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 210, 'X1 起点上一镜应为 S4 起点 210');
});

test('N-E21 无时间轴：四个跳转按钮禁用且 title 说明原因', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  for (const id of ['btn-prev-act', 'btn-next-act', 'btn-prev-shot', 'btn-next-shot']) {
    assert.equal(await e.page.isDisabled(sel(id)), true, `${id} 无表时应禁用`);
    assert.match((await e.page.getAttribute(sel(id), 'title')) ?? '', /无可用时间轴/);
  }
});

// ---------------------------------------------------------------- N-E22…N-E27 双轨

test('N-E22 双轨存在与点击：2 个幕块、5 个镜块，点块跳起帧', async () => {
  await requireNav(e.page);
  assert.equal(await e.page.locator(sel('timeline-act')).count(), 2);
  assert.equal(await e.page.locator(sel('timeline-shot-block')).count(), 5);

  await e.page.click(`${sel('timeline-act')}[data-act-id="2"]`);
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 90);

  await e.page.click(`${sel('timeline-shot-block')}[data-shot-id="S4"]`);
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 210);
});

test('N-E23 双轨位置比例：幕 2 left 30%、S3 left 30% width 40%', async () => {
  await requireNav(e.page);
  const styleOf = async (selector: string) =>
    (await e.page.getAttribute(selector, 'style')) ?? '';
  const act2 = await styleOf(`${sel('timeline-act')}[data-act-id="2"]`);
  assert.match(act2, /left:\s*30%/, `幕 2 位置：${act2}`);
  const s3 = await styleOf(`${sel('timeline-shot-block')}[data-shot-id="S3"]`);
  assert.match(s3, /left:\s*30%/, `S3 left：${s3}`);
  assert.match(s3, /width:\s*40%/, `S3 width：${s3}`);
});

test('N-E24 旧拖拽轨仍自由跳帧：点 50% → 150±6，不是 90 或 210', async () => {
  // 保护性用例：基线与实现后都必须通过（风险 R1）。
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '时间轴轨道不可见');
  await e.page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  await e.page.waitForTimeout(500);
  const frame = await currentFrame(e.page);
  assert.ok(Math.abs(frame - 150) <= 6, `点轨道 50% 应到 150±6，实际 ${frame}`);
});

test('N-E25 意见刻度仍只选意见：点 mark 选中该条且帧为锚点', async () => {
  // 保护性用例：基线与实现后都必须通过。
  await gotoFrame(e, 60);
  await saveFrameNote(e, '刻度意见');
  await gotoFrame(e, 200);

  const mark = e.page.locator('.timeline__mark').first();
  await mark.waitFor({state: 'visible', timeout: 5000});
  await mark.click();
  await e.page.waitForTimeout(500);
  assert.ok((await e.page.locator('.note--active').count()) > 0, '点刻度应选中该意见');
  const activeText = (await e.page.textContent('.note--active')) ?? '';
  assert.match(activeText, /刻度意见/);
  assert.equal(await currentFrame(e.page), 60, '点刻度应跳到意见锚点帧');
});

test('N-E26 无表回退单轨：无 timeline-act / timeline-shot-block，轨道仍可跳帧', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  assert.equal(await e.page.locator(sel('timeline-act')).count(), 0);
  assert.equal(await e.page.locator(sel('timeline-shot-block')).count(), 0);

  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '无表时轨道必须仍在');
  await e.page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  await e.page.waitForTimeout(500);
  const frame = await currentFrame(e.page);
  assert.ok(frame > 40 && frame < 80, `无表时点轨道 50% 应到约 60，实际 ${frame}`);
});

test('N-E27 播放头跨三行：高度覆盖 timeline__stack', async () => {
  await requireNav(e.page);
  const head = await e.page.locator('.timeline__head').boundingBox();
  const stack = await e.page.locator('.timeline__stack').boundingBox();
  assert.ok(head, '播放头不可见');
  assert.ok(stack, 'timeline__stack 不可见');
  assert.ok(
    head!.height >= stack!.height - 2,
    `播放头高 ${head!.height} 未覆盖 stack 高 ${stack!.height}`,
  );
});

// ---------------------------------------------------------------- N-E28…N-E31 镜头过滤

test('N-E28 仅看当前镜头：S1 的 2 条可见，S3 的 1 条被过滤', async () => {
  await gotoFrame(e, 0);
  await saveFrameNote(e, 'S1-甲');
  await gotoFrame(e, 30);
  await saveFrameNote(e, 'S1-乙');
  await gotoFrame(e, 90);
  await saveFrameNote(e, 'S3-丙');
  assert.equal(readNotes(e.reviewDir).length, 3, '前置：应落盘 3 条');

  await gotoFrame(e, 0);
  const filter = await onlyShotFilter();
  assert.equal(await filter.isDisabled(), false, '当前帧在 S1 内，勾选框应可用');
  await filter.check();
  await e.page.waitForTimeout(300);

  const texts = await e.page.$$eval('[data-testid=note-item] .note__text', (nodes) =>
    nodes.map((n) => n.textContent ?? ''),
  );
  // 用同一比较器排序两侧：JS 默认 sort 按 UTF-16 码位（乙 U+4E59 < 甲 U+7532），
  // 与期望值书写顺序不一致，这里统一用 localeCompare('zh-Hans-CN')。
  const collator = new Intl.Collator('zh-Hans-CN');
  assert.deepEqual(
    texts.sort((a, b) => collator.compare(a, b)),
    ['S1-甲', 'S1-乙'].sort((a, b) => collator.compare(a, b)),
    `过滤结果：${JSON.stringify(texts)}`,
  );

  await filter.uncheck();
  await e.page.waitForTimeout(300);
  assert.equal(await e.page.locator('[data-testid=note-item]').count(), 3);
});

test('N-E29 与「只看需复核」取交集（不是覆盖）', async () => {
  await gotoFrame(e, 0);
  await saveFrameNote(e, '交集-甲');
  await gotoFrame(e, 30);
  await saveFrameNote(e, '交集-乙');

  await gotoFrame(e, 0);
  await (await onlyShotFilter()).check();
  await e.page.waitForTimeout(250);
  assert.equal(await e.page.locator('[data-testid=note-item]').count(), 2, '前置：仅镜头过滤后 2 条');

  // 两条待处理意见的帧锚均可精确派生 → needsReview=false。
  // 再勾「只看需复核」后，交集应为 0 条（若是覆盖语义则仍为 2 条）。
  await e.page.locator(sel('note-only-review')).check();
  await e.page.waitForTimeout(250);
  assert.equal(
    await e.page.locator('[data-testid=note-item]').count(),
    0,
    '两个勾选框必须是交集：无 needsReview 意见时结果应为空',
  );
  const empty = (await e.page.textContent('[data-testid=notes-panel]')) ?? '';
  assert.match(empty, /当前镜头暂无意见|暂无意见/, `空态文案不符：${empty}`);

  await e.page.locator(sel('note-only-review')).uncheck();
  await e.page.locator(sel('note-only-shot')).uncheck();
});

test('N-E30 当前帧不在任何镜头内：勾选框禁用且过滤不生效', async () => {
  // 注意：不在镜头空隙（如 280）新建意见——既有服务端契约要求新建锚点落在真实镜头内。
  // 本用例只需「存在若干意见」+「当前帧落在镜头外」两个条件。
  await gotoFrame(e, 0);
  await saveFrameNote(e, '镜头内意见');
  await gotoFrame(e, 90);
  await saveFrameNote(e, '另一镜头意见');

  const filter = await onlyShotFilter();
  await filter.check();
  await e.page.waitForTimeout(250);
  assert.equal(await e.page.locator('[data-testid=note-item]').count(), 1, '前置：S3 内应只剩 1 条');

  await gotoFrame(e, 280);
  assert.equal(await filter.isDisabled(), true, '镜头外时勾选框应禁用');
  assert.match((await filter.getAttribute('title')) ?? '', /当前帧不在任何镜头内/);
  assert.equal(
    await e.page.locator('[data-testid=note-item]').count(),
    2,
    '镜头外时即使此前勾选也不得生效',
  );

  // 清理：勾选框在镜头外是 disabled，直接 uncheck() 会等 30s 超时。
  // 先回到镜头内使其可用，再取消勾选，避免污染后续用例。
  await gotoFrame(e, 0);
  assert.equal(await filter.isDisabled(), false, '回到镜头内后勾选框应恢复可用');
  await filter.uncheck();
  await e.page.waitForTimeout(200);
});

test('N-E31 切换合成重置镜头过滤', async () => {
  await gotoFrame(e, 0);
  const filter = await onlyShotFilter();
  await filter.check();
  assert.equal(await filter.isChecked(), true);

  await selectComposition(e.page, 'Nav-Ultra-21x9');
  const after = e.page.locator(sel('note-only-shot'));
  assert.equal(await after.isChecked(), false, '切合成后镜头过滤应重置');
});

// ---------------------------------------------------------------- N-E32 零 error

test('N-E32 全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
