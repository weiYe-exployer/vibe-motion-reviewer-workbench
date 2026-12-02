/** R9-ASPECT-02 非法尺寸兜底 E2E（A-E07、A-E13…A-E15）。
 *
 * 夹具 `test/fixtures/aspect-invalid`：`Broken-0x0`（声明在最前）+ `Ok-16x9`。
 *
 * 基线（v0.2.0）预期红：没有错误边界，Remotion 渲染期 `validateDimension` 抛
 * `TypeError`，整棵 React 树卸载 → 白屏，`composition-select` 永不出现。
 *
 * 控制台口径（实现设计 §3.1.1 / U13 冻结）：React 被错误边界捕获后仍会输出
 * `console.error`，边界无法消除。因此本文件**豁免**「零 console error」，
 * 改为断言「每条 error 都来自被审工程的 validateDimension，且不含工作台自身代码栈」。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {chromium, type Browser, type BrowserContext, type Page} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {INVALID_FIXTURE, freshReviewDir, enablePicking, readNotes} from './nav-helpers.ts';

type InvalidE2E = {
  server: ServerHandle;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  reviewDir: string;
  errors: string[];
};

let e: InvalidE2E;

before(async () => {
  const reviewDir = freshReviewDir('aspect-invalid');
  fs.writeFileSync(
    path.join(reviewDir, 'timeline.json'),
    fs.readFileSync(path.join(INVALID_FIXTURE, 'timeline.json'), 'utf8'),
  );
  const server = await startServer(resolveProject(INVALID_FIXTURE, {reviewDir}), {
    port: 0,
    onLog: () => {},
  });
  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err).slice(0, 500)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 500)}`);
  });
  await page.goto(`${server.url}/`, {waitUntil: 'load', timeout: 60000});
  e = {server, browser, context, page, reviewDir, errors};
});

after(async () => {
  if (!e) return;
  await e.context.close();
  await e.browser.close();
  e.server.close();
});

/** 读取 `<select>` 选项（页面白屏时返回 null，给出可读失败）。 */
async function optionsOrNull(): Promise<Array<{value: string; disabled: boolean; text: string}> | null> {
  try {
    await e.page.waitForSelector('[data-testid=composition-select]', {timeout: 30000});
  } catch {
    return null;
  }
  return e.page.$$eval('[data-testid=composition-select] option', (nodes) =>
    nodes.map((n) => ({
      value: (n as HTMLOptionElement).value,
      disabled: (n as HTMLOptionElement).disabled,
      text: n.textContent ?? '',
    })),
  );
}

test('A-E13 非法尺寸合成不拖垮工作台：页面可用、option 数 2、合法合成可渲染、有兜底 banner', async () => {
  const opts = await optionsOrNull();
  assert.ok(
    opts,
    `页面白屏：[data-testid=composition-select] 未出现。errors=${JSON.stringify(e.errors.slice(0, 3))}`,
  );
  assert.equal(opts!.length, 2, `option 数 ${opts!.length}：${JSON.stringify(opts)}`);

  const broken = opts!.find((o) => o.value === 'Broken-0x0');
  assert.ok(broken, '缺少 Broken-0x0 选项');
  assert.equal(broken!.disabled, true, '非法尺寸合成应被置灰不可选');

  const ok = opts!.find((o) => o.value === 'Ok-16x9');
  assert.ok(ok);
  assert.equal(ok!.disabled, false, '合法合成必须可选');

  await e.page.selectOption('[data-testid=composition-select]', 'Ok-16x9');
  await e.page.waitForTimeout(900);
  const text = await e.page.evaluate(() => document.body.innerText);
  assert.match(text, /OK-MARK/, '合法合成未渲染');

  await e.page.waitForSelector('[data-testid=render-error-banner]', {timeout: 10000});
  const banner = (await e.page.textContent('[data-testid=render-error-banner]')) ?? '';
  assert.match(banner, /声明非法/, `兜底提示文案不符：${banner}`);
  assert.equal(
    await e.page.getAttribute('[data-testid=render-error-banner]', 'role'),
    'status',
    '兜底提示应为 role=status（不是 error 级）',
  );
});

test('A-E07 程序化选择非法尺寸合成被拦截，当前合成与点选状态不变', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Ok-16x9');
  await e.page.waitForTimeout(600);
  const before = await e.page.inputValue('[data-testid=composition-select]');

  // 直接改 value 并派发 change，模拟绕过 disabled 的程序化选择
  await e.page.evaluate(() => {
    const sel = document.querySelector('[data-testid=composition-select]') as HTMLSelectElement;
    sel.value = 'Broken-0x0';
    sel.dispatchEvent(new Event('change', {bubbles: true}));
  });
  await e.page.waitForTimeout(500);

  const after = await e.page.inputValue('[data-testid=composition-select]');
  assert.equal(after, before, `非法尺寸被程序化选中：${after}`);
  assert.equal(
    await e.page.getAttribute('[data-testid=btn-pick]', 'aria-pressed'),
    'false',
    '点选状态不应被非法选择改变',
  );
});

test('A-E14 崩溃兜底下合法合成仍可点选并落盘', async () => {
  await e.page.selectOption('[data-testid=composition-select]', 'Ok-16x9');
  await e.page.waitForTimeout(900);
  await enablePicking(e.page);

  // OK-MARK 是居中的 <h1>，点舞台中心
  const stage = await e.page.locator('[data-composition-width]').boundingBox();
  assert.ok(stage, '舞台不可见');
  const width = Number(await e.page.getAttribute('[data-composition-width]', 'data-composition-width'));
  const scale = stage!.width / width;
  await e.page.mouse.click(stage!.x + 960 * scale, stage!.y + 540 * scale);
  await e.page.waitForTimeout(300);

  await e.page.fill('[data-testid=note-text]', '兜底下的合法点选');
  await e.page.click('[data-testid=note-save]');
  await e.page.waitForTimeout(900);

  const note = readNotes(e.reviewDir).find((n) => n.text === '兜底下的合法点选');
  assert.ok(note, '合法合成在错误边界兜底下无法保存意见（CompositionManager 可能已失效）');
  assert.equal(note.compositionId, 'Ok-16x9');
});

test('A-E15 崩溃来源可归因：错误均来自被审工程 validateDimension，不含工作台自身代码栈', async () => {
  const errors = e.errors.filter((m) => m.startsWith('console:') || m.startsWith('pageerror:'));
  assert.ok(errors.length > 0, '预期至少有一条来自被审工程非法尺寸声明的错误（证明夹具确实触发）');
  for (const message of errors) {
    assert.match(
      message,
      /must be positive|must be an integer|must be finite|must not be NaN|must be a number/,
      `出现无法归因到 validateDimension 的错误：${message}`,
    );
    assert.doesNotMatch(
      message,
      /\/src\/ui\//,
      `错误栈包含工作台自身代码（工作台在非法尺寸路径上抛错）：${message}`,
    );
  }
});
