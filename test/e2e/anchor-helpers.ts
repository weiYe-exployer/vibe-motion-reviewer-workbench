/** 「意见两态 + 定义级定位」E2E 专用设施。
 *
 * 与 `test/e2e/helpers.ts` 的区别：被测工程是独立夹具
 * `test/fixtures/anchor-resolution`（单合成 Anchors-16x9，180 帧），
 * 与 `examples/review-animation` 完全解耦，因此不受示例 390 帧改动影响。
 *
 * 隔离：夹具复制到 `<home>/tmp/vr-anchor-resolution-<随机>`，review 目录
 * 用 `mkdtemp` 唯一命名，服务 `port: 0`，浏览器 headless。
 * 交互只用真实鼠标与键盘（禁止 dispatchEvent）。
 */

import {chromium, type Browser, type BrowserContext, type Page} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

export const FIXTURE = fixtureCopy('anchor-resolution');

export const COMP = {
  id: 'Anchors-16x9',
  width: 1280,
  height: 720,
  fps: 30,
  durationInFrames: 180,
};

/** 镜头表：A1 覆盖 [0,60)，A2 覆盖 [60,180)。用于构造「原帧越出原镜头、落到另一幕」。 */
export const TIMELINE = {
  version: 1,
  compositions: {
    [COMP.id]: {
      version: 1,
      fps: COMP.fps,
      shots: [
        {shotId: 'A1', start: 0, durationInFrames: 60, actId: 1},
        {shotId: 'A2', start: 60, durationInFrames: 120, actId: 2},
      ],
      acts: [
        {actId: 1, start: 0, durationInFrames: 60},
        {actId: 2, start: 60, durationInFrames: 120},
      ],
    },
  },
};

/** 夹具里各元素的合成坐标（与 src/index.tsx 一致）。 */
export const AT = {
  /** data-review-id="anchors-stable" 的圆心。 */
  stable: {x: 160, y: 160},
  /** 三个同定义实例中的第二个（React key=1）。 */
  instance1: {x: 420, y: 290},
  /** 共享祖先下第一个子元素。 */
  groupFirst: {x: 800, y: 300},
  /** 同定义、无 key 的第一个实例。 */
  pairFirst: {x: 1050, y: 200},
  /** 唯一定义、无自身标识、无 key 的 `<ellipse>`（点选只得到 cssPath）。 */
  cssOnly: {x: 100, y: 500},
};

export type AnchorE2E = {
  server: ServerHandle;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  reviewDir: string;
  at: (cx: number, cy: number) => Promise<{x: number; y: number}>;
  errors: string[];
};

export function freshReviewDir(name: string): string {
  return uniqueDir(`vr-anchor-review-${name}`);
}

export async function openAnchorE2E(
  name: string,
  opts: {reviewDir?: string; notes?: unknown[]; projectDir?: string} = {},
): Promise<AnchorE2E> {
  const reviewDir = opts.reviewDir ?? freshReviewDir(name);
  fs.mkdirSync(reviewDir, {recursive: true});
  fs.writeFileSync(path.join(reviewDir, 'timeline.json'), JSON.stringify(TIMELINE));
  if (opts.notes) writeNotes(reviewDir, opts.notes);

  const projectDir = opts.projectDir ?? FIXTURE;
  const server = await startServer(resolveProject(projectDir, {reviewDir}), {
    port: 0,
    onLog: () => {},
  });
  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  // 让「复制当前源码位置」写入真实剪贴板，供 V-10 读回核对（Chromium 需显式授权）。
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(server.url).origin,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`);
  });

  await page.goto(`${server.url}/`, {waitUntil: 'load', timeout: 60000});
  await waitReady(page);

  const at = async (cx: number, cy: number) => {
    const box = await page.locator('[data-composition-width]').boundingBox();
    if (!box) throw new Error('舞台不可见');
    const width = Number(await page.getAttribute('[data-composition-width]', 'data-composition-width'));
    const scale = box.width / width;
    return {x: box.x + cx * scale, y: box.y + cy * scale};
  };

  return {server, browser, context, page, reviewDir, at, errors};
}

export async function closeAnchorE2E(e: AnchorE2E): Promise<void> {
  await e.context.close();
  await e.browser.close();
  e.server.close();
}

export async function waitReady(page: Page): Promise<void> {
  await page.waitForSelector('[data-testid=composition-select]', {timeout: 30000});
  await page.waitForSelector('[data-composition-width]', {timeout: 30000});
  await page.waitForFunction(
    () => !document.querySelector('[data-testid=timeline-banner]')?.textContent?.includes('校验中'),
    {timeout: 30000},
  );
  await page.waitForSelector('[data-testid=notes-panel]', {timeout: 30000});
}

/** 重新加载并等待工作台就绪（合成元数据注册、时间轴绑定）。 */
export async function reload(e: AnchorE2E): Promise<void> {
  await e.page.reload({waitUntil: 'load', timeout: 60000});
  await waitReady(e.page);
}

export function readNotes(reviewDir: string): any[] {
  const file = path.join(reviewDir, 'feedback.json');
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeNotes(reviewDir: string, notes: unknown[]): void {
  fs.writeFileSync(path.join(reviewDir, 'feedback.json'), `${JSON.stringify(notes, null, 2)}\n`);
}

export function readFeedbackBytes(reviewDir: string): string {
  return fs.readFileSync(path.join(reviewDir, 'feedback.json'), 'utf8');
}

/** 真实鼠标点选 + 填写 + 保存；返回落盘后的 note。 */
export async function pickAndSave(
  e: AnchorE2E,
  point: {x: number; y: number},
  text: string,
): Promise<any> {
  const pressed = await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed');
  if (pressed !== 'true') await e.page.click('[data-testid=btn-pick]');
  await e.page.waitForSelector('[data-testid=hit-layer]', {timeout: 5000});

  const p = await e.at(point.x, point.y);
  await e.page.mouse.move(p.x, p.y);
  await e.page.waitForTimeout(120);
  await e.page.mouse.click(p.x, p.y);
  await e.page.waitForTimeout(250);

  await e.page.fill('[data-testid=note-text]', text);
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(600);

  const note = readNotes(e.reviewDir).find((n) => n.text === text);
  if (!note) throw new Error(`意见未落盘：${text}`);
  return note;
}

/** 跳到指定帧（点时间轴比例位置，再用方向键校正到精确帧）。 */
export async function seekToFrame(e: AnchorE2E, frame: number): Promise<void> {
  const box = await e.page.locator('[data-testid=timeline-track]').boundingBox();
  if (!box) throw new Error('时间轴不可见');
  const ratio = Math.min(0.999, Math.max(0, frame / COMP.durationInFrames));
  await e.page.mouse.click(box.x + box.width * ratio, box.y + box.height / 2);
  await e.page.waitForTimeout(200);
  for (let i = 0; i < 120 && (await currentFrame(e)) !== frame; i++) {
    await e.page.locator('[data-testid=timeline-track]').focus();
    await e.page.keyboard.press((await currentFrame(e)) < frame ? 'ArrowRight' : 'ArrowLeft');
    await e.page.waitForTimeout(30);
  }
}

export async function currentFrame(e: AnchorE2E): Promise<number> {
  const text = (await e.page.textContent('[data-testid=frame-readout]')) ?? '';
  return Number(text.trim());
}

// ---------------------------------------------------------------- 通过真实 HTTP 端点驱动 Agent 动作

/** 以 Agent 身份提交完成回执（复用运行中工作台的本地 HTTP 端点）。 */
export async function completeViaHttp(
  e: AnchorE2E,
  id: string,
  expectedRevision: number,
  summary: string,
): Promise<{status: number; body: string}> {
  const res = await fetch(`${e.server.url}/api/feedback/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    headers: {'content-type': 'application/json', origin: e.server.url},
    body: JSON.stringify({expectedRevision, summary}),
  });
  return {status: res.status, body: await res.text()};
}

// ---------------------------------------------------------------- 列表与定位读取

/** 按正文找到意见条目（真实 DOM 定位，不依赖内部状态）。 */
export function noteItem(page: Page, text: string) {
  return page.locator('[data-testid=note-item]').filter({hasText: text});
}

/**
 * 该条目是否提供「跳到当前定义」入口。
 *
 * 宽容匹配：`data-testid` 含 `jump`，或按钮/链接文案含「跳转 / 查看当前 / 定位到」。
 */
export async function hasJumpControl(item: ReturnType<Page['locator']>): Promise<boolean> {
  if ((await item.locator('[data-testid*=jump]').count()) > 0) return true;
  const byText = item.getByRole('button', {name: /跳转|查看当前|定位到|查看当前定义/});
  if ((await byText.count()) > 0) return true;
  const links = item.getByRole('link', {name: /跳转|查看当前|定位到/});
  return (await links.count()) > 0;
}

/** 该条目是否显示「当前定义 / 当前位置」这一层信息（区别于只读的原位置）。 */
export async function hasCurrentLocation(item: ReturnType<Page['locator']>): Promise<boolean> {
  if ((await item.locator('[data-testid*=current]').count()) > 0) return true;
  const text = (await item.textContent()) ?? '';
  return /当前(定义|位置|行|源码)/.test(text);
}

/** 该条目是否给出「定位失效 / 不可用」提示（排除泛化的「需复核」）。 */
export async function hasInvalidationNotice(item: ReturnType<Page['locator']>): Promise<boolean> {
  const text = (await item.textContent()) ?? '';
  return /定位(已)?失效|源码定位已失效|无法定位|定位暂不可用|找不到该 JSX 定义|定义已删除/.test(text);
}

/** 该条目是否提示「实例无法确认，需要重新点选」。 */
export async function hasRePickNotice(item: ReturnType<Page['locator']>): Promise<boolean> {
  const text = (await item.textContent()) ?? '';
  return /重新点选|实例无法确认|无法确认实例|候选不唯一/.test(text);
}

/** 该条目是否仍展示原始位置（历史详情保留原位置）。 */
export async function showsOriginalLocation(item: ReturnType<Page['locator']>): Promise<boolean> {
  const text = (await item.textContent()) ?? '';
  return /src\/[\w.-]+\.tsx:\d+:\d+/.test(text);
}

/** 条目上显示的第一处 `src/<file>.tsx:line:col`；没有则 null。 */
export async function displayedLocation(
  item: ReturnType<Page['locator']>,
): Promise<{file: string; line: number; column: number} | null> {
  const text = (await item.textContent()) ?? '';
  const match = /(src\/[\w./-]+\.tsx):(\d+):(\d+)/.exec(text);
  if (!match) return null;
  return {file: match[1], line: Number(match[2]), column: Number(match[3])};
}

/** 源码里含 needle 的那个元素的 1-based 起止行列（用于核对「当前行号」）。 */
export function lineOf(
  projectDir: string,
  needle: string,
  file = 'src/index.tsx',
): {line: number; column: number} {
  const text = fs.readFileSync(path.join(projectDir, file), 'utf8');
  const idx = text.indexOf(needle);
  if (idx < 0) throw new Error(`源码里找不到：${needle}`);
  const before = text.slice(0, idx);
  const line = before.split('\n').length;
  const column = idx - before.lastIndexOf('\n');
  return {line, column};
}

// ---------------------------------------------------------------- 验收后补测（2026-12-01）

/**
 * 条目是否显示「实例按创建时记录，未在当前构建复核」这一层提示。
 *
 * 验收后裁决 A：只有 `data-review-id` 能确认实例；裸 key 仅在已知定义且作用域可确认时
 * 作线索；`cssPath` / 无实例证据时必须显式告知「实例未复核」。
 */
export async function hasInstanceUnverifiedNotice(
  item: ReturnType<Page['locator']>,
): Promise<boolean> {
  if ((await item.locator('[data-testid*=instance-unverified]').count()) > 0) return true;
  const text = (await item.textContent()) ?? '';
  return /实例[^。\n]{0,24}(未|没有|无法)[^。\n]{0,12}(复核|确认)|实例按创建时记录/.test(text);
}

/** 读取真实剪贴板文本（需在 `openAnchorE2E` 已授权 clipboard-read 的上下文里）。 */
export async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

/** 条目上「复制当前源码位置」按钮（唯一确认且未修正时才应存在）。 */
export function copyCurrentControl(item: ReturnType<Page['locator']>) {
  return item.locator('[data-testid=jsx-anchor-jump]');
}
