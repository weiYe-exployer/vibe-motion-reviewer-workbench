/** R10-NAV 左侧导航 / 目录树 / 面包屑 / 跳段 / 多轨 / 序列过滤 E2E（N-E01…N-E32）。
 *
 * v0.4.0（R11-SEQ-02/03/05）口径变更：
 * - 大纲从「幕/镜（timeline.json）」改为「Remotion 原生序列树」；
 * - 面包屑从 `breadcrumb-act/shot` 改为 `breadcrumb-path`；
 * - 底部从幕/镜双轨改为序列多轨（`timeline-sequence*`）；
 * - 「仅看当前镜头」改为「仅看当前序列」；
 * - 不再有「无 timeline.json」提示与时间轴绑定失败降级。
 *
 * 夹具 `test/fixtures/aspect-nav`：6 个尺寸合法合成、两级 `<Folder>`；
 * 主合成 `Nav-Main-16x9`（300 帧）含两个**平级** `<Sequence>`：
 *   `Hero` [0,300)、`Pic` [0,300) —— 两者完全重叠，用于验证「同起点去重」与重叠取后开始者。
 *
 * 基线（v0.3.0）预期红：`outline-sequence` / `breadcrumb-path` / `timeline-sequence`
 * 等新增节点不存在，用例在 `requireNav` 或首次等待处给出可读失败。
 *
 * 上一版两处笔误已规避：同级排序按**逐级作用域**校验；中文排序统一用
 * `Intl.Collator('zh-Hans-CN')`；不对 `disabled` 的 checkbox 调用 `uncheck()`。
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

/** 「仅看当前序列」勾选框；带 5s 可见等待，基线缺失时快速失败。 */
async function onlySequenceFilter() {
  const locator = e.page.locator(sel('note-only-shot'));
  try {
    await locator.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=note-only-shot]：「仅看当前序列」过滤尚未实现（R11-SEQ-04）');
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

/** 大纲里全部序列行的结构键。 */
async function outlineKeys(): Promise<string[]> {
  return e.page.$$eval('[data-testid=outline-sequence]', (nodes) =>
    nodes.map((n) => n.getAttribute('data-sequence-key') ?? ''),
  );
}

/**
 * 按显示名找大纲行。
 *
 * 主合成根是 `<AbsoluteFill>`，Remotion 会把它注册成隐式序列（`<AbsoluteFill>`）。
 * 这类透明包装壳默认被压平（`showInTimeline === false` 语义），不再出现在大纲里；
 * `Hero` / `Pic` 的结构键仍可能因父链变化，因此按显示名定位，不硬编码结构键。
 */
function outlineRowByName(name: string) {
  return e.page
    .locator('[data-testid=outline-sequence]')
    .filter({has: e.page.locator('.outline__label', {hasText: new RegExp(`^${name}$`)})});
}

/** 底部时间轴里按结构键末尾找序列块（键可能是 `Hero#0`，也可能是 `<AbsoluteFill>#0/Hero#0`）。 */
function timelineBlockBySuffix(nameAndOrdinal: string) {
  return e.page.locator(
    `[data-testid=timeline-sequence][data-sequence-key="${nameAndOrdinal}"], ` +
      `[data-testid=timeline-sequence][data-sequence-key$="/${nameAndOrdinal}"]`,
  );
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

test('N-E02 双 Tab 切换：默认目录、切到大纲再切回；大纲 Tab 文案为「序列 / 分镜」', async () => {
  await requireNav(e.page);
  assert.equal(await e.page.getAttribute(sel('nav-tab-compositions'), 'aria-selected'), 'true');
  assert.equal(await e.page.getAttribute(sel('nav-tab-outline'), 'aria-selected'), 'false');
  // R11-SEQ-02：Tab 文案改为「序列 / 分镜」，aria-label 同步。
  const tabText = (await e.page.textContent(sel('nav-tab-outline'))) ?? '';
  assert.match(tabText, /序列/, `大纲 Tab 文案未改为「序列 / 分镜」：${tabText}`);
  assert.match(
    (await e.page.getAttribute(sel('nav-tab-outline'), 'aria-label')) ?? '',
    /序列/,
    '大纲 Tab 的 aria-label 未同步',
  );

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

test('N-E04 目录排序：逐级作用域内先 folder 后合成，同级按 Intl.Collator 排序', async () => {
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

  // 设计 §4.3 的排序规则是「**同级内**先 folder、后合成」，不是全局扁平文档序。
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

  // 根级合成按 Intl.Collator('zh-Hans-CN', {numeric: true}) 排序
  const collator = new Intl.Collator('zh-Hans-CN', {numeric: true});
  const rootOrder = scopes!.root.filter((x) => x.kind === 'composition').map((x) => x.key);
  assert.deepEqual(
    rootOrder,
    [...rootOrder].sort((a, b) => collator.compare(a, b)),
    `根级合成顺序不符：${JSON.stringify(rootOrder)}`,
  );

  // 每个 folder 的直接子合成同样按 collator 排序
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

// ---------------------------------------------------------------- N-E10…N-E16 大纲（序列树）

test('N-E10 大纲结构：Hero 与 Pic 两个平级序列都存在，层级相同', async () => {
  await openTab('outline');
  const hero = outlineRowByName('Hero');
  const pic = outlineRowByName('Pic');
  assert.equal(await hero.count(), 1, `大纲缺 Hero：${JSON.stringify(await outlineKeys())}`);
  assert.equal(await pic.count(), 1, `大纲缺 Pic：${JSON.stringify(await outlineKeys())}`);
  assert.equal(
    await hero.getAttribute('data-depth'),
    await pic.getAttribute('data-depth'),
    'Hero 与 Pic 在源码里平级，大纲层级必须相同',
  );
  // 透明包装壳默认压平：`<AbsoluteFill>` 与媒体节点都不得进入大纲。
  const labels = await e.page.$$eval('[data-testid=outline-sequence] .outline__label', (nodes) =>
    nodes.map((n) => (n.textContent ?? '').trim()),
  );
  assert.ok(!labels.includes('<Img>'), `媒体节点不得进入大纲：${JSON.stringify(labels)}`);
  assert.ok(!labels.includes('<AbsoluteFill>'), `透明包装壳不得进入大纲：${JSON.stringify(labels)}`);
});

test('N-E11 大纲帧范围：闭区间 absFrom–(absFrom+absDuration-1)', async () => {
  await openTab('outline');
  for (const name of ['Hero', 'Pic']) {
    const text = ((await outlineRowByName(name).locator('.outline__range').textContent()) ?? '').trim();
    assert.equal(text, '0–299', `${name} 的帧范围应为 0–299，实际 ${text}`);
  }
});

test('N-E12 大纲显示名：name prop 原样展示，透明包装壳默认压平', async () => {
  await openTab('outline');
  assert.equal(await outlineRowByName('Hero').count(), 1);
  assert.equal(await outlineRowByName('Pic').count(), 1);
  // 显式 `name` prop 原样展示，不得被替换成「未命名序列」。
  const labels = await e.page.$$eval('[data-testid=outline-sequence] .outline__label', (nodes) =>
    nodes.map((n) => (n.textContent ?? '').trim()),
  );
  assert.ok(labels.includes('Hero'), `具名序列应原样展示：${JSON.stringify(labels)}`);
  assert.ok(labels.includes('Pic'), `具名序列应原样展示：${JSON.stringify(labels)}`);
  // Remotion 自动注册的 `<AbsoluteFill>` 是透明包装壳：默认压平，不进大纲。
  assert.ok(
    !labels.includes('<AbsoluteFill>'),
    `透明包装壳不得进入大纲：${JSON.stringify(labels)}`,
  );
  // 压平后子序列上移：Hero/Pic 都是顶层（depth 0）。
  assert.equal(await outlineRowByName('Hero').getAttribute('data-depth'), '0');
  assert.equal(await outlineRowByName('Pic').getAttribute('data-depth'), '0');
});

test('N-E13 点序列行跳帧：seekTo(absFrom) 并暂停', async () => {
  await openTab('outline');
  await gotoFrame(e, 150);
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(300);
  await outlineRowByName('Hero').click();
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 0, '点 Hero 应跳到起帧 0');
  assert.equal((await e.page.textContent(sel('btn-play')))?.trim(), '播放', '跳转后应处于暂停');
});

test('N-E14 实时高亮随帧更新：重叠序列同帧都高亮，最内层唯一', async () => {
  await openTab('outline');
  await gotoFrame(e, 62);
  await e.page.waitForTimeout(300);
  const currentLabels = await e.page.$$eval(
    '[data-testid=outline-sequence][data-current="true"] .outline__label',
    (nodes) => nodes.map((n) => (n.textContent ?? '').trim()),
  );
  assert.ok(
    currentLabels.includes('Hero') && currentLabels.includes('Pic'),
    `重叠段应同时高亮：${JSON.stringify(currentLabels)}`,
  );
  // 同起点时没有「后开始者」，实现必须给出确定的最内层标记（不能两个都标）。
  const innermost = await e.page.$$eval(
    '[data-testid=outline-sequence][data-current-innermost="true"]',
    (nodes) => nodes.map((n) => n.getAttribute('data-sequence-key')),
  );
  assert.equal(innermost.length, 1, `最内层必须唯一：${JSON.stringify(innermost)}`);
});

test('N-E15 大纲搜索：匹配名称与结构键，命中保留祖先链', async () => {
  await openTab('outline');
  await e.page.fill(sel('nav-search'), 'Hero');
  await e.page.waitForTimeout(300);
  const visible = await e.page.$$eval('[data-testid=outline-sequence]', (nodes) =>
    nodes
      .filter((n) => (n as HTMLElement).offsetParent !== null)
      .map((n) => (n.querySelector('.outline__label')?.textContent ?? '').trim()),
  );
  assert.ok(visible.includes('Hero'), `搜索结果缺 Hero：${JSON.stringify(visible)}`);
  assert.ok(!visible.includes('Pic'), `搜索 Hero 不应命中 Pic：${JSON.stringify(visible)}`);

  await e.page.fill(sel('nav-search'), '');
  await e.page.waitForTimeout(300);
});

test('N-E16 无序列合成：大纲空态 data-reason=no-sequences，且不出现 timeline.json 字样', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  await openTab('outline');
  const empty = e.page.locator(sel('outline-empty'));
  await empty.waitFor({state: 'visible', timeout: 5000});
  assert.equal(await empty.getAttribute('data-reason'), 'no-sequences');
  const text = (await empty.textContent()) ?? '';
  assert.match(text, /没有.*Sequence|按整片审阅/);
  assert.doesNotMatch(text, /timeline\.json/);
  assert.equal(await e.page.locator(sel('outline-sequence')).count(), 0);
});

// ---------------------------------------------------------------- N-E18 面包屑

test('N-E18 面包屑：序列路径 A / B；间隙为 —；保留合成/画幅/尺寸', async () => {
  await requireNav(e.page);
  await gotoFrame(e, 0);
  const crumb = e.page.locator(sel('breadcrumb-path'));
  try {
    await crumb.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=breadcrumb-path]：序列面包屑尚未实现（R11-SEQ-02）');
  }
  const path = (await crumb.textContent())?.trim() ?? '';
  assert.match(path, /Hero|Pic/, `帧 0 应命中序列：${path}`);
  assert.match(await crumb.getAttribute('data-path') ?? '', /#0/);

  assert.match(await textOf('breadcrumb-composition'), /Nav-Main-16x9/);
  assert.equal(await textOf('breadcrumb-aspect'), '16:9');
  assert.match(await textOf('breadcrumb-size'), /1920×1080/);

  // 退役断言点
  assert.equal(await e.page.locator(sel('breadcrumb-act')).count(), 0);
  assert.equal(await e.page.locator(sel('breadcrumb-shot')).count(), 0);
});

// ---------------------------------------------------------------- N-E19…N-E21 跳段

test('N-E19 组跳转：首组起点上一组禁用；末组下一组禁用', async () => {
  await requireNav(e.page);
  await gotoFrame(e, 0);
  assert.equal(await e.page.isDisabled(sel('btn-prev-act')), true, '首组起点上一组应禁用');
  await gotoFrame(e, 299);
  assert.equal(await e.page.isDisabled(sel('btn-next-act')), true, '末组下一组应禁用');
  // 组内（帧 150）→ 回本组起点 0
  await gotoFrame(e, 150);
  await e.page.click(sel('btn-prev-act'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 0, '组内上一组应回本组起点');
});

test('N-E20 段跳转：首段起点上一段禁用；段内回本段起点', async () => {
  await requireNav(e.page);
  await gotoFrame(e, 0);
  assert.equal(await e.page.isDisabled(sel('btn-prev-shot')), true, '首段起点上一段禁用');
  await gotoFrame(e, 150);
  await e.page.click(sel('btn-prev-shot'));
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 0, '段内上一段应回本段起点');
});

test('N-E21 无序列合成：四个跳转按钮禁用且 title 说明原因', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  for (const id of ['btn-prev-act', 'btn-next-act', 'btn-prev-shot', 'btn-next-shot']) {
    assert.equal(await e.page.isDisabled(sel(id)), true, `${id} 零序列时应禁用`);
    const title = (await e.page.getAttribute(sel(id), 'title')) ?? '';
    assert.match(title, /没有序列|无序列/, `${id} title 未说明原因：${title}`);
  }
});

// ---------------------------------------------------------------- N-E22…N-E27 多轨

test('N-E22 多轨存在与点击：Hero/Pic 块存在，点块跳起帧', async () => {
  await requireNav(e.page);
  const blocks = e.page.locator(sel('timeline-sequence'));
  try {
    await blocks.first().waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=timeline-sequence]：序列多轨尚未实现（R11-SEQ-03）');
  }
  assert.ok((await blocks.count()) >= 2, `序列块至少 2 个，实际 ${await blocks.count()}`);
  assert.equal(await timelineBlockBySuffix('Hero#0').count(), 1, '缺 Hero 序列块');
  assert.equal(await timelineBlockBySuffix('Pic#0').count(), 1, '缺 Pic 序列块');
  await e.page.click(sel('btn-play'));
  await e.page.waitForTimeout(300);
  await timelineBlockBySuffix('Hero#0').click();
  await e.page.waitForTimeout(400);
  assert.equal(await currentFrame(e.page), 0);
  assert.equal((await e.page.textContent(sel('btn-play')))?.trim(), '播放');
});

test('N-E23 序列块位置比例：Hero/Pic 都是 left 0%、width 100%', async () => {
  await requireNav(e.page);
  const hero = (await timelineBlockBySuffix('Hero#0').getAttribute('style')) ?? '';
  assert.match(hero, /left:\s*0/, `Hero left：${hero}`);
  assert.match(hero, /width:\s*100/, `Hero width：${hero}`);
  const pic = (await timelineBlockBySuffix('Pic#0').getAttribute('style')) ?? '';
  assert.match(pic, /left:\s*0/, `Pic left：${pic}`);
  assert.match(pic, /width:\s*100/, `Pic width：${pic}`);
});

test('N-E24 旧拖拽轨仍自由跳帧：点 50% → 150±6，不是 0', async () => {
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

test('N-E26 无序列回退单轨：无 timeline-sequence，轨道仍可跳帧', async () => {
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  assert.equal(await e.page.locator(sel('timeline-sequence')).count(), 0);
  assert.equal(await e.page.locator(sel('timeline-sequence-row')).count(), 0);

  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  assert.ok(box, '无序列时轨道必须仍在');
  await e.page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height / 2);
  await e.page.waitForTimeout(500);
  const frame = await currentFrame(e.page);
  assert.ok(frame > 40 && frame < 80, `无序列时点轨道 50% 应到约 60，实际 ${frame}`);
});

test('N-E27 播放头跨行：高度覆盖 timeline__stack', async () => {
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

// ---------------------------------------------------------------- N-E28…N-E31 序列过滤

test('N-E28 仅看当前序列：Hero 的 2 条可见，Pic 的 1 条被过滤', async () => {
  // Hero 与 Pic 完全重叠，靠「最内层」区分：新建意见落在 Hero 还是 Pic 由实现决定，
  // 因此这里不预设落在哪一个，而是按落盘结果分组断言。
  await gotoFrame(e, 10);
  await saveFrameNote(e, '序列甲');
  await gotoFrame(e, 30);
  await saveFrameNote(e, '序列乙');
  await gotoFrame(e, 90);
  await saveFrameNote(e, '序列丙');
  const notes = readNotes(e.reviewDir);
  assert.equal(notes.length, 3, '前置：应落盘 3 条');

  await gotoFrame(e, 0);
  const filter = await onlySequenceFilter();
  assert.equal(await filter.isDisabled(), false, '当前帧在序列内，勾选框应可用');
  await filter.check();
  await e.page.waitForTimeout(300);

  const currentKey = notes.find((n) => n.text === '序列甲')!.frameAnchor.shotId;
  const expected = notes
    .filter((n) => n.frameAnchor.shotId === currentKey)
    .map((n) => n.text);
  const texts = await e.page.$$eval('[data-testid=note-item] .note__text', (nodes) =>
    nodes.map((n) => n.textContent ?? ''),
  );
  const collator = new Intl.Collator('zh-Hans-CN');
  assert.deepEqual(
    texts.sort((a, b) => collator.compare(a, b)),
    expected.sort((a, b) => collator.compare(a, b)),
    `过滤结果：${JSON.stringify(texts)}（当前序列 ${currentKey}）`,
  );

  await filter.uncheck();
  await e.page.waitForTimeout(300);
  assert.equal(await e.page.locator('[data-testid=note-item]').count(), 3);
});

test('N-E29 与「只看需复核」取交集（不是覆盖）', async () => {
  await gotoFrame(e, 10);
  await saveFrameNote(e, '交集-甲');
  await gotoFrame(e, 30);
  await saveFrameNote(e, '交集-乙');

  await gotoFrame(e, 0);
  await (await onlySequenceFilter()).check();
  await e.page.waitForTimeout(250);
  assert.equal(await e.page.locator('[data-testid=note-item]').count(), 2, '前置：仅序列过滤后 2 条');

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
  assert.match(empty, /当前序列暂无意见|暂无意见/, `空态文案不符：${empty}`);

  await e.page.locator(sel('note-only-review')).uncheck();
  await e.page.locator(sel('note-only-shot')).uncheck();
});

test('N-E30 当前帧不在任何序列内：勾选框禁用且过滤不生效', async () => {
  // 主合成两个序列都覆盖全片 [0,300)，因此「不在任何序列内」只能在零序列合成上验证。
  await selectComposition(e.page, 'Nav-Portrait-9x16');
  const filter = await onlySequenceFilter();
  assert.equal(await filter.isDisabled(), true, '零序列时勾选框应禁用');
  const title = (await filter.getAttribute('title')) ?? '';
  assert.match(title, /当前帧不在任何序列内|没有序列/, `title 未说明原因：${title}`);
  // disabled 时不得调用 uncheck()（会等 30s 超时）；直接断言未勾选。
  assert.equal(await filter.isChecked(), false);

  await selectComposition(e.page, 'Nav-Main-16x9');
});

test('N-E31 切换合成重置序列过滤', async () => {
  await gotoFrame(e, 0);
  const filter = await onlySequenceFilter();
  await filter.check();
  assert.equal(await filter.isChecked(), true);

  await selectComposition(e.page, 'Nav-Ultra-21x9');
  const after = e.page.locator(sel('note-only-shot'));
  assert.equal(await after.isChecked(), false, '切合成后序列过滤应重置');
});

// ---------------------------------------------------------------- N-E32 零 error

test('N-E32 全程无 console error / pageerror', async () => {
  assert.deepEqual(e.errors, []);
});
