/** v0.4.0 原生序列 E2E 公共设施（R11-SEQ / R11-PLAYER）。
 *
 * 被测工程是 `test/fixtures/sequences`（两个合成）：
 *  - `Seq-Nested`（1920×1080，30fps，480 帧）：3 层嵌套、`<Series>`、隐藏节点、
 *    1 帧序列、条件渲染序列、`playbackRate=2`、`trimBefore`。
 *  - `Seq-Plain`（1280×720，30fps，90 帧）：零 `<Sequence>`，验证回退单轨。
 *
 * 隔离：夹具复制到 `<home>/tmp/vr-sequences-<随机>`，review 目录 `mkdtemp` 唯一命名，
 * 服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。
 *
 * 绝对窗口（与 `src/index.tsx` 一一对应，改动夹具必须同步本表）：
 *
 * | 结构键 | 窗口 |
 * | --- | --- |
 * | `Act1#0` | [0, 120) |
 * | `Act1#0/Scene#0` | [20, 80) |
 * | `Act1#0/Scene#0/Beat#0` | [30, 31) |
 * | `Fast#0` | [130, 155)（父时钟 25） |
 * | `Trimmed#0` | [190, 250) |
 * | `Hidden#0/HiddenChild#0` | [265, 285) |
 * | `Acts#0` | [300, 400) |
 * | `Acts#0/ShotA#0` | [300, 340) |
 * | `Acts#0/ShotB#0` | [340, 400) |
 * | `Conditional#0` | [420, 440) |
 */

import {chromium, type Browser, type BrowserContext, type Page} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

export const FIXTURE = fixtureCopy('sequences');

export const NESTED = {
  id: 'Seq-Nested',
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 480,
};
export const PLAIN = {id: 'Seq-Plain', width: 1280, height: 720, fps: 30, durationInFrames: 90};

/** 各元素的合成坐标中心（与 `src/index.tsx` 的 Box 位置对应，Box 为 260×120）。 */
export const AT = {
  root: {x: 170, y: 100},
  act1: {x: 490, y: 100},
  scene: {x: 810, y: 100},
  beat: {x: 1130, y: 100},
  fast: {x: 490, y: 280},
  trimmed: {x: 810, y: 280},
  hiddenChild: {x: 1130, y: 280},
  shotA: {x: 490, y: 460},
  shotB: {x: 810, y: 460},
  conditional: {x: 1130, y: 460},
  plain: {x: 550, y: 300},
};

/** 大纲中应出现的全部可见结构键（隐藏节点自身除外，其子节点压平后仍在）。 */
export const VISIBLE_KEYS = [
  'Act1#0',
  'Act1#0/Scene#0',
  'Act1#0/Scene#0/Beat#0',
  'Fast#0',
  'Trimmed#0',
  'Hidden#0/HiddenChild#0',
  'Acts#0',
  'Acts#0/ShotA#0',
  'Acts#0/ShotB#0',
  'Conditional#0',
];

export type SeqE2E = {
  server: ServerHandle;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  reviewDir: string;
  at: (cx: number, cy: number) => Promise<{x: number; y: number}>;
  stage: () => Promise<{x: number; y: number; width: number; height: number; scale: number}>;
  errors: string[];
};

export function freshReviewDir(name: string): string {
  return uniqueDir(`vr-seq-review-${name}`);
}

export async function openSeqE2E(
  name: string,
  opts: {viewport?: {width: number; height: number}; reviewDir?: string} = {},
): Promise<SeqE2E> {
  const reviewDir = opts.reviewDir ?? freshReviewDir(name);
  const server = await startServer(resolveProject(FIXTURE, {reviewDir}), {
    port: 0,
    onLog: () => {},
  });
  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext({
    viewport: opts.viewport ?? {width: 1440, height: 900},
  });
  const page = await context.newPage();
  // 红测基线：缺失的 data-testid 应在 5s 内给出可读失败，而不是 30s 空转。
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`);
  });

  await page.goto(`${server.url}/`, {waitUntil: 'load', timeout: 60000});
  await waitWorkbench(page);

  const stage = async () => {
    const box = await page.locator('[data-composition-width]').boundingBox();
    if (!box) throw new Error('舞台不可见');
    const width = Number(await page.getAttribute('[data-composition-width]', 'data-composition-width'));
    return {...box, scale: box.width / width};
  };
  const at = async (cx: number, cy: number) => {
    const s = await stage();
    return {x: s.x + cx * s.scale, y: s.y + cy * s.scale};
  };

  return {server, browser, context, page, reviewDir, at, stage, errors};
}

export async function closeSeqE2E(e: SeqE2E): Promise<void> {
  await e.context.close();
  await e.browser.close();
  e.server.close();
}

/** 等合成收割、注册与序列扫描结束（扫描遮罩消失）。 */
export async function waitWorkbench(page: Page): Promise<void> {
  await page.waitForSelector('[data-testid=composition-select]', {timeout: 30000});
  await page.waitForSelector('[data-composition-width]', {timeout: 30000});
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid=frame-readout]');
      return el !== null && el.textContent !== null && el.textContent.trim() !== '';
    },
    {timeout: 30000},
  );
  await page.waitForSelector('[data-testid=notes-panel]', {timeout: 30000});
  await waitScanDone(page);
}

/**
 * 等序列扫描结束。
 *
 * 扫描遮罩只在扫描期间存在；若实现已经结束扫描（或该合成零序列、扫描瞬间完成），
 * 遮罩可能一次都不出现。因此先给 1.5s 的「出现窗口」，之后按「消失」等待，
 * 不用固定的长超时把基线（完全没有扫描节点）拖成 30s 空转。
 */
export async function waitScanDone(page: Page, timeoutMs = 30000): Promise<void> {
  const appeared = await page
    .waitForSelector('[data-testid=sequence-scan]', {timeout: 1500})
    .then(() => true)
    .catch(() => false);
  if (!appeared) return;
  await page.waitForSelector('[data-testid=sequence-scan]', {
    state: 'detached',
    timeout: timeoutMs,
  });
}

/** 切到大纲 Tab；缺失时给出可读失败（基线红测）。 */
export async function openOutlineTab(page: Page): Promise<void> {
  const tab = page.locator('[data-testid=nav-tab-outline]');
  try {
    await tab.waitFor({state: 'visible', timeout: 5000});
  } catch {
    throw new Error('未找到 [data-testid=nav-tab-outline]：左侧导航尚未实现');
  }
  await tab.click();
  await page.waitForTimeout(250);
}

/** 大纲里所有序列行的结构键（含折叠隐藏的行）。 */
export async function outlineKeys(page: Page): Promise<string[]> {
  return page.$$eval('[data-testid=outline-sequence]', (nodes) =>
    nodes.map((n) => n.getAttribute('data-sequence-key') ?? ''),
  );
}

/** 大纲里某结构键的行。 */
export function outlineRow(page: Page, key: string) {
  return page.locator(`[data-testid=outline-sequence][data-sequence-key="${key}"]`);
}

/** 当前高亮（`data-current=true`）的序列键，按 DOM 顺序。 */
export async function currentOutlineKeys(page: Page): Promise<string[]> {
  return page.$$eval(
    '[data-testid=outline-sequence][data-current="true"]',
    (nodes) => nodes.map((n) => n.getAttribute('data-sequence-key') ?? ''),
  );
}

/** 真实鼠标 + 方向键精确跳到某帧（与 v0.3.0 的 gotoFrame 同口径）。 */
export async function gotoFrame(
  e: SeqE2E,
  frame: number,
  total = NESTED.durationInFrames,
): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  if (!box) throw new Error('时间轴不可见');
  const ratio = total > 0 ? Math.min(0.999, Math.max(0, frame / total)) : 0;
  await e.page.mouse.click(box.x + box.width * ratio, box.y + box.height / 2);
  await e.page.waitForTimeout(200);
  for (let i = 0; i < 400 && (await currentFrame(e.page)) !== frame; i++) {
    await e.page.locator('[data-testid=timeline-track]').focus();
    await e.page.keyboard.press((await currentFrame(e.page)) < frame ? 'ArrowRight' : 'ArrowLeft');
    await e.page.waitForTimeout(20);
  }
}

export async function currentFrame(page: Page): Promise<number> {
  const text = (await page.textContent('[data-testid=frame-readout]')) ?? '';
  return Number(text.trim());
}

export function readNotes(reviewDir: string): any[] {
  const file = path.join(reviewDir, 'feedback.json');
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export async function enablePicking(page: Page): Promise<void> {
  const pressed = await page.getAttribute('[data-testid=btn-pick]', 'aria-pressed');
  if (pressed !== 'true') await page.click('[data-testid=btn-pick]');
  await page.waitForSelector('[data-testid=hit-layer]', {timeout: 5000});
}

export async function clickAt(e: SeqE2E, cx: number, cy: number): Promise<void> {
  const p = await e.at(cx, cy);
  await e.page.mouse.move(p.x, p.y);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(p.x, p.y);
  await e.page.waitForTimeout(250);
}

export async function selectComposition(page: Page, id: string): Promise<void> {
  await page.selectOption('[data-testid=composition-select]', id);
  await page.waitForTimeout(400);
  await waitScanDone(page);
}

/** 清空 review 目录里的反馈并重载页面（每个用例的干净起点）。 */
export async function resetNotes(e: SeqE2E): Promise<void> {
  for (const f of ['feedback.json', 'feedback.md']) {
    const p = path.join(e.reviewDir, f);
    if (fs.existsSync(p)) fs.rmSync(p);
  }
  await e.page.reload({waitUntil: 'load'});
  await waitWorkbench(e.page);
  await e.page.waitForTimeout(300);
}

/** 填一条整帧意见并保存。 */
export async function saveFrameNote(e: SeqE2E, text: string): Promise<void> {
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(600);
}
