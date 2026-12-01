/** E2E 公共设施：启动服务 + Playwright chromium + 夹具项目。
 *
 * 约定：
 * - 被测项目来自 `test/fixtures/e2e`（3 合成，主合成含 SVG/文字/图片/全屏背景/透明元素/data-review-id），
 *   运行时复制到 `<home>/tmp/vr-e2e-<随机>` 唯一目录；不依赖仓库外固定夹具。
 * - 写入一律 `<home>/tmp/` 下唯一 review 目录，**真实夹具只读**。
 * - 浏览器用项目 devDependency `playwright@1.65.1`（`from 'playwright'`），不用 npx 缓存路径。
 * - 每个测试文件用 before/after 复用同一个服务与浏览器，避免反复启动。
 */

import {chromium, type Browser, type BrowserContext, type Page} from 'playwright';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

export const FIXTURE = fixtureCopy('e2e');

export const MAIN = {id: 'Rich-16x9', width: 1280, height: 720, fps: 30, durationInFrames: 300};
export const PORTRAIT = {id: 'Portrait-3x4', width: 720, height: 960};

/** 夹具里各元素在合成坐标系里的位置（与 src/index.tsx 对应）。 */
export const AT = {
  /** <circle cx=200 cy=260 r=60> 在 g translate(60,60) 内 → 中心 (260, 320) */
  circle: {x: 260, y: 320},
  /** <rect x=360 y=200 w=180 h=120> 在 g translate(60,60) 内 → 中心 (510, 320) */
  rect: {x: 510, y: 320},
  /** <text x=0 y=60> 在 g translate(60,60) 内；文字基线在 y≈60，取字形中部 */
  title: {x: 200, y: 110},
  /** 标题两个词之间（「初级视觉皮层」与「V1」之间） */
  titleGap: {x: 390, y: 110},
  /** <Img> 在 (900,80) 200×150 → 中心 (1000, 155) */
  img: {x: 1000, y: 155},
  /** 透明 div 在 (900,500) 120×120 → 中心 (960, 560) */
  ghost: {x: 960, y: 560},
};

export type E2E = {
  server: ServerHandle;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  reviewDir: string;
  /** 合成坐标 → 页面坐标。 */
  at: (cx: number, cy: number) => Promise<{x: number; y: number}>;
  /** 舞台在页面上的矩形与缩放。 */
  stage: () => Promise<{x: number; y: number; width: number; height: number; scale: number}>;
  errors: string[];
};

export function freshReviewDir(name: string): string {
  return uniqueDir(`vr-e2e-review-${name}`);
}

export async function openE2E(
  name: string,
  opts: {viewport?: {width: number; height: number}; timeline?: unknown; reviewDir?: string} = {},
): Promise<E2E> {
  const reviewDir = opts.reviewDir ?? freshReviewDir(name);
  if (opts.timeline !== undefined) {
    fs.writeFileSync(
      path.join(reviewDir, 'timeline.json'),
      typeof opts.timeline === 'string' ? opts.timeline : JSON.stringify(opts.timeline),
    );
  }
  const server = await startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}});
  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext({
    viewport: opts.viewport ?? {width: 1440, height: 900},
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`);
  });
  await page.goto(`${server.url}/`, {waitUntil: 'load', timeout: 60000});
  // 等待合成收割 + 注册完成（默认合成已选中）
  await page.waitForSelector('[data-testid=composition-select]', {timeout: 30000});
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid=frame-readout]');
      return el !== null && el.textContent !== null;
    },
    {timeout: 30000},
  );
  await page.waitForSelector('[data-composition-width]', {timeout: 30000});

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

  return {
    server,
    browser,
    context,
    page,
    reviewDir,
    at,
    stage,
    errors,
  };
}

export async function closeE2E(e: E2E): Promise<void> {
  await e.context.close();
  await e.browser.close();
  e.server.close();
}

// ---------------------------------------------------------------- 通过真实 CLI 打开任意项目

const CLI = path.resolve(import.meta.dirname, '../../bin/vibe-review.mjs');

export type CliE2E = E2E & {stopCli: () => Promise<void>};

/**
 * 用真实 CLI（`bin/vibe-review.mjs`）打开一个项目，再连 Playwright。
 *
 * 与 `openE2E` 的区别：`openE2E` 在进程内 `startServer()`，适合夹具；
 * 这里走完整 CLI 路径（参数解析、打包、监听），用于验收「用户实际怎么用」。
 */
export async function openE2EProject(opts: {
  projectDir: string;
  reviewDir?: string;
  /** 复制进 `<reviewDir>/timeline.json` 的时间轴文件（不修改源）。 */
  timelineSource?: string;
  viewport?: {width: number; height: number};
}): Promise<CliE2E> {
  const reviewDir = opts.reviewDir ?? uniqueDir('vr-e2e-cli-review');
  fs.mkdirSync(reviewDir, {recursive: true});
  if (opts.timelineSource) {
    fs.copyFileSync(opts.timelineSource, path.join(reviewDir, 'timeline.json'));
  }

  const child = spawn(
    process.execPath,
    [
      CLI,
      opts.projectDir,
      '--no-open',
      '--port',
      '0',
      '--review-dir',
      reviewDir,
      ...(opts.timelineSource ? ['--timeline', path.join(reviewDir, 'timeline.json')] : []),
    ],
    {stdio: ['ignore', 'pipe', 'pipe']},
  );
  let stdout = '';
  let stderr = '';
  child.stdout!.on('data', (c) => (stdout += c));
  child.stderr!.on('data', (c) => (stderr += c));

  const stopCli = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('close', () => resolve());
      child.kill('SIGINT');
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
      }, 5000).unref?.();
    });

  let url: string;
  try {
    url = await new Promise<string>((resolve, reject) => {
      const deadline = Date.now() + 120000;
      const tick = setInterval(() => {
        const m = /http:\/\/127\.0\.0\.1:\d+/.exec(stdout);
        if (m) {
          clearInterval(tick);
          resolve(m[0]);
        } else if (child.exitCode !== null) {
          clearInterval(tick);
          reject(new Error(`CLI 退出 ${child.exitCode}\n${stdout}\n${stderr}`));
        } else if (Date.now() > deadline) {
          clearInterval(tick);
          reject(new Error(`CLI 超时未打印地址\n${stdout}\n${stderr}`));
        }
      }, 100);
    });
  } catch (err) {
    await stopCli();
    throw err;
  }

  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext({
    viewport: opts.viewport ?? {width: 1440, height: 900},
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`);
  });
  await page.goto(`${url}/`, {waitUntil: 'load', timeout: 60000});
  await page.waitForSelector('[data-testid=composition-select]', {timeout: 30000});
  await page.waitForSelector('[data-composition-width]', {timeout: 30000});
  // 等时间轴绑定完成（PUT /api/compositions 回来前 banner 显示 pending）
  await page
    .waitForFunction(
      () => !document.querySelector('[data-testid=timeline-banner]')?.textContent?.includes('校验中'),
      {timeout: 30000},
    )
    .catch(() => {});

  const stage = async () => {
    const box = await page.locator('[data-composition-width]').boundingBox();
    if (!box) throw new Error('舞台不可见');
    const width = Number(
      await page.getAttribute('[data-composition-width]', 'data-composition-width'),
    );
    return {...box, scale: box.width / width};
  };
  const at = async (cx: number, cy: number) => {
    const s = await stage();
    return {x: s.x + cx * s.scale, y: s.y + cy * s.scale};
  };

  const serverLike = {
    port: Number(new URL(url).port),
    url,
    close: () => {},
  } as ServerHandle;

  return {
    server: serverLike,
    browser,
    context,
    page,
    reviewDir,
    at,
    stage,
    errors,
    stopCli,
  };
}

/** 读取落盘的意见。 */
export function readNotes(reviewDir: string): any[] {
  const file = path.join(reviewDir, 'feedback.json');
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 进入点选模式（若未开启）。 */
export async function enablePicking(page: Page): Promise<void> {
  const pressed = await page.getAttribute('[data-testid=btn-pick]', 'aria-pressed');
  if (pressed !== 'true') await page.click('[data-testid=btn-pick]');
  await page.waitForSelector('[data-testid=hit-layer]', {timeout: 5000});
}

/** 点舞台上的合成坐标。 */
export async function clickAt(e: E2E, cx: number, cy: number): Promise<void> {
  const p = await e.at(cx, cy);
  await e.page.mouse.move(p.x, p.y);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(p.x, p.y);
  await e.page.waitForTimeout(250);
}

/** 跳到指定帧（点时间轴比例位置）。 */
export async function seekToFrame(e: E2E, frame: number, total: number): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  if (!box) throw new Error('时间轴不可见');
  const ratio = total > 0 ? Math.min(0.999, Math.max(0, frame / total)) : 0;
  await e.page.mouse.click(box.x + box.width * ratio, box.y + box.height / 2);
  await e.page.waitForTimeout(400);
}

export async function currentFrame(e: E2E): Promise<number> {
  const text = (await e.page.textContent('[data-testid=frame-readout]')) ?? '';
  return Number(text.trim());
}
