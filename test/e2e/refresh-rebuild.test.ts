/** 回归：刷新页面（GET /）按需检测源码变动并自动重建，无需重启工作台。
 *
 * 覆盖：
 * 1. 源码未变时刷新直接命中缓存，不触发重建。
 * 2. 源码修改后直接刷新浏览器（不重启服务），页面展示最新内容且 bundle 响应带 no-store。
 * 3. 源码存在语法错误时刷新，保留上次可用预览并显示 rebuild-error-banner，服务不崩溃。
 * 4. 修复语法错误后再次刷新，banner 消失并加载最新画面。
 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {chromium, type Browser, type Page} from 'playwright';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

let projectDir: string;
let reviewDir: string;
let server: ServerHandle;
let browser: Browser;
let page: Page;
const logs: string[] = [];

before(async () => {
  projectDir = fixtureCopy('mini');
  reviewDir = uniqueDir('vr-e2e-review-refresh-rebuild');
  server = await startServer(resolveProject(projectDir, {reviewDir}), {
    port: 0,
    onLog: (msg) => logs.push(msg),
  });
  browser = await chromium.launch({headless: true});
  page = await browser.newPage({viewport: {width: 1280, height: 800}});
  await page.goto(`${server.url}/`, {waitUntil: 'load', timeout: 60_000});
  await page.waitForSelector('text=MINI FIXTURE', {timeout: 30_000});
});

after(async () => {
  await browser?.close();
  server?.close();
  if (reviewDir) fs.rmSync(reviewDir, {recursive: true, force: true});
  if (projectDir) fs.rmSync(projectDir, {recursive: true, force: true});
});

test('刷新重建：源码未变时刷新不触发重新打包，响应带 no-store', async () => {
  const beforeCount = logs.filter((l) => l.includes('检测到源码变动')).length;
  const res = await page.reload({waitUntil: 'load', timeout: 60_000});
  assert.ok(res, '刷新应返回响应');
  assert.equal(res.headers()['cache-control'], 'no-store');
  await page.waitForSelector('text=MINI FIXTURE', {timeout: 15_000});

  const afterCount = logs.filter((l) => l.includes('检测到源码变动')).length;
  assert.equal(afterCount, beforeCount, '源码未变时刷新不应触发重新打包');
  assert.equal(await page.locator('[data-testid=rebuild-error-banner]').count(), 0);
});

test('刷新重建：修改视频源码后直接刷新浏览器即加载最新画面', async () => {
  const entry = path.join(projectDir, 'src/index.tsx');
  const orig = fs.readFileSync(entry, 'utf8');
  fs.writeFileSync(entry, orig.replace('MINI FIXTURE', 'UPDATED BY REFRESH'));

  const bundleHeaders: string[] = [];
  const onResponse = (r: {url: () => string; headers: () => Record<string, string>}) => {
    if (r.url().endsWith('/bundle.js')) {
      bundleHeaders.push(r.headers()['cache-control'] ?? '');
    }
  };
  page.on('response', onResponse);
  try {
    await page.reload({waitUntil: 'load', timeout: 60_000});
    await page.waitForSelector('text=UPDATED BY REFRESH', {timeout: 30_000});
  } finally {
    page.off('response', onResponse);
  }

  assert.ok(
    bundleHeaders.includes('no-store'),
    `/bundle.js 应返回 Cache-Control: no-store，实际：${JSON.stringify(bundleHeaders)}`,
  );
  assert.equal(await page.locator('[data-testid=rebuild-error-banner]').count(), 0);
});

test('刷新重建：语法错误时保留上次可用预览并展示报错横幅，修复后再刷新自动恢复', async () => {
  const entry = path.join(projectDir, 'src/index.tsx');
  const goodSource = fs.readFileSync(entry, 'utf8');

  // 写入语法错误
  fs.writeFileSync(entry, 'export const broken = <<<;\n');
  await page.reload({waitUntil: 'load', timeout: 60_000});
  // 上次可用预览仍应正常展示
  await page.waitForSelector('text=UPDATED BY REFRESH', {timeout: 30_000});
  // 同时应显示重新打包失败横幅
  await page.waitForSelector('[data-testid=rebuild-error-banner]', {timeout: 10_000});
  const bannerText = (await page.locator('[data-testid=rebuild-error-banner]').textContent()) ?? '';
  assert.match(bannerText, /重新打包失败/);

  // 修复源码并更新文案，再次刷新应自动恢复并清除横幅
  fs.writeFileSync(entry, goodSource.replace('UPDATED BY REFRESH', 'RECOVERED AFTER FIX'));
  await page.reload({waitUntil: 'load', timeout: 60_000});
  await page.waitForSelector('text=RECOVERED AFTER FIX', {timeout: 30_000});
  assert.equal(
    await page.locator('[data-testid=rebuild-error-banner]').count(),
    0,
    '源码修复并刷新后报错横幅应清除',
  );
});
