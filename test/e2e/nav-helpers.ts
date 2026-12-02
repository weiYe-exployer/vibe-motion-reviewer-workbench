/** v0.3.0 任意画幅 + 左侧导航 E2E 公共设施（v0.4.0 演进：时间轴退役）。
 *
 * 被测工程是 `test/fixtures/aspect-nav`（6 个尺寸合法合成、两级 `<Folder>`、
 * 主合成含两个**平级** `<Sequence>`：`Hero` 与 `Pic`，都是 `[0,300)`），
 * 并额外提供导航就绪等待与「真实鼠标 + 方向键收敛」的精确跳帧。
 *
 * v0.4.0（R11-SEQ-05）：不再写 `timeline.json`、不再等 `timeline-banner`；
 * 改为等序列扫描结束（`[data-testid=sequence-scan]` 消失）。
 * 序列树的深度/Series/隐藏覆盖由 `test/e2e/sequence-helpers.ts` 与
 * `sequence-tree.test.ts` 负责，本设施只保留「平级序列 + 目录树 + 画幅」路径。
 *
 * 隔离：夹具复制到 `<home>/tmp/vr-aspect-nav-<随机>`，review 目录
 * `mkdtemp` 唯一命名，服务 `port: 0`，浏览器 headless，交互只用真实鼠标键盘。
 */

import {chromium, type Browser, type BrowserContext, type Page} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

export const FIXTURE = fixtureCopy('aspect-nav');
export const INVALID_FIXTURE = fixtureCopy('aspect-invalid');

/** 主合成（默认挑选目标）。 */
export const MAIN = {id: 'Nav-Main-16x9', width: 1920, height: 1080, fps: 30, durationInFrames: 300};

/** 主合成里各元素在合成坐标系的位置（与 `test/fixtures/aspect-nav/src/index.tsx` 对应）。 */
export const AT = {
  /** `<text>` 内第一个 `<tspan>`「初级视觉皮层」中部。 */
  title: {x: 300, y: 210},
  /** 两个 `<tspan>` 之间的词间隙（x≈828，y 取字形中部）。 */
  titleGap: {x: 828, y: 250},
  /** `<circle cx=300 cy=560 r=100>`（在 g translate(90,90) 内）。 */
  circle: {x: 390, y: 650},
  /** `<rect x=560 y=460 w=300 h=200>` 中心（加 translate）。 */
  rect: {x: 800, y: 650},
  /** `<Img>` 在 (1450,150) 320×240 的中心。 */
  img: {x: 1610, y: 270},
};

/** 各画幅的中心圆点选目标（合成坐标）。 */
export const CENTER = {
  'Nav-Portrait-9x16': {x: 540, y: 960},
  'Nav-Square-1x1': {x: 500, y: 500},
  'Nav-Ultra-21x9': {x: 1280, y: 540},
  'Nav-Classic-4x3': {x: 720, y: 540},
};

export type NavE2E = {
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
  return uniqueDir(`vr-nav-review-${name}`);
}

export async function openNavE2E(
  name: string,
  opts: {viewport?: {width: number; height: number}} = {},
): Promise<NavE2E> {
  const reviewDir = freshReviewDir(name);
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
  // 显式传入的 timeout 仍按各自的值生效。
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

/** 等合成收割、注册与序列扫描结束。 */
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
  // 扫描遮罩只在扫描期间存在；先给 1.5s 出现窗口，再等它消失。
  const appeared = await page
    .waitForSelector('[data-testid=sequence-scan]', {timeout: 1500})
    .then(() => true)
    .catch(() => false);
  if (appeared) {
    await page.waitForSelector('[data-testid=sequence-scan]', {state: 'detached', timeout: 30000});
  }
}

export async function closeNavE2E(e: NavE2E): Promise<void> {
  await e.context.close();
  await e.browser.close();
  e.server.close();
}

/** 导航节点是否存在（基线无导航 → false，用于快速给出可读失败）。 */
export async function navPresent(page: Page, timeoutMs = 4000): Promise<boolean> {
  try {
    await page.waitForSelector('[data-testid=nav]', {timeout: timeoutMs});
    return true;
  } catch {
    return false;
  }
}

export async function requireNav(page: Page): Promise<void> {
  const ok = await navPresent(page);
  if (!ok) {
    throw new Error('未找到 [data-testid=nav]：左侧导航尚未实现（R10-NAV-01）');
  }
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

/** 点舞台上的合成坐标（真实鼠标移动 + 点击）。 */
export async function clickAt(e: NavE2E, cx: number, cy: number): Promise<void> {
  const p = await e.at(cx, cy);
  await e.page.mouse.move(p.x, p.y);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(p.x, p.y);
  await e.page.waitForTimeout(250);
}

export async function currentFrame(page: Page): Promise<number> {
  const text = (await page.textContent('[data-testid=frame-readout]')) ?? '';
  return Number(text.trim());
}

/**
 * 精确跳到某帧：真实鼠标点轨道近似位置，再用方向键逐帧收敛。
 *
 * 保留这条「点轨道 + 方向键」路径，正是 R10-NAV-05 要求的「旧拖拽轨仍可自由跳帧」；
 * 导航相关用例也复用它，避免把旧轨道的语义偷换成「点块跳起点」。
 */
export async function gotoFrame(e: NavE2E, frame: number, total = MAIN.durationInFrames): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  if (!box) throw new Error('时间轴不可见');
  const ratio = total > 0 ? Math.min(0.999, Math.max(0, frame / total)) : 0;
  await e.page.mouse.click(box.x + box.width * ratio, box.y + box.height / 2);
  await e.page.waitForTimeout(200);
  for (let i = 0; i < 200 && (await currentFrame(e.page)) !== frame; i++) {
    await e.page.locator('[data-testid=timeline-track]').focus();
    await e.page.keyboard.press((await currentFrame(e.page)) < frame ? 'ArrowRight' : 'ArrowLeft');
    await e.page.waitForTimeout(20);
  }
}

/** 切换合成（通过既有 `<select>`；导航项与它共享同一处理函数）。
 *
 * 先断言选项可选：基线门禁未解除时给出可读失败，而不是让 Playwright 空转 30 秒。
 */
export async function selectComposition(page: Page, id: string): Promise<void> {
  const disabled = await page.$eval(
    `[data-testid=composition-select] option[value="${id}"]`,
    (n) => (n as HTMLOptionElement).disabled,
  );
  if (disabled) {
    throw new Error(`合成 ${id} 仍被禁用（R9-ASPECT-01 门禁未解除）`);
  }
  await page.selectOption('[data-testid=composition-select]', id);
  await page.waitForTimeout(900);
}

/** 填一条整帧意见并保存。 */
export async function saveFrameNote(e: NavE2E, text: string): Promise<void> {
  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(700);
}

/** 清空 review 目录里的反馈并重载页面（每个用例的干净起点）。 */
export async function resetNotes(e: NavE2E): Promise<void> {
  for (const f of ['feedback.json', 'feedback.md']) {
    const p = path.join(e.reviewDir, f);
    if (fs.existsSync(p)) fs.rmSync(p);
  }
  await e.page.reload({waitUntil: 'load'});
  await waitWorkbench(e.page);
  await e.page.waitForTimeout(400);
}
