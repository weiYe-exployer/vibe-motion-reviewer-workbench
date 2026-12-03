/** 回归：同帧挂载 >24 条 <Audio> 的合成必须正常渲染与播放，不得触发 Remotion 共享音频标签池上限崩溃。 */

import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium, type Browser, type Page} from 'playwright';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

const FIXTURE = fixtureCopy('many-audio');

let server: ServerHandle;
let browser: Browser;
let page: Page;
let reviewDir: string;
const consoleErrors: string[] = [];
const pageErrors: string[] = [];

before(async () => {
  reviewDir = uniqueDir('vr-e2e-review-audio-pool');
  server = await startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}});
  browser = await chromium.launch({headless: true});
  page = await browser.newPage({viewport: {width: 1280, height: 800}});
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.goto(`${server.url}/`, {waitUntil: 'load', timeout: 60000});
  await page.waitForSelector('[data-testid=many-audio-frame]', {timeout: 30000});
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (reviewDir) await fs.rm(reviewDir, {recursive: true, force: true}).catch(() => {});
});

test('超过 24 条并行 <Audio> 的合成正常渲染且可播放，无 sharedAudioTags 崩溃', async () => {
  assert.equal(
    await page.locator('[data-testid=stage-render-error]').count(),
    0,
    '不应出现合成渲染错误回退',
  );
  const text = (await page.locator('[data-testid=many-audio-frame]').textContent()) ?? '';
  assert.match(text, /MANY AUDIO FRAME \d+/);

  // 点击播放，验证帧号实际前进。
  await page.click('[data-testid=btn-play]');
  await page.waitForTimeout(500);
  await page.click('[data-testid=btn-play]');
  await page.waitForTimeout(200);

  const afterText = (await page.locator('[data-testid=many-audio-frame]').textContent()) ?? '';
  const m = afterText.match(/MANY AUDIO FRAME (\d+)/);
  assert.ok(m && Number(m[1]) > 0, `播放后帧号应前进，实际：${afterText}`);

  const sharedAudioErr = consoleErrors.find((e) => e.includes('Html5Audio'));
  assert.equal(sharedAudioErr, undefined, `不应触发 Html5Audio 上限错误：${sharedAudioErr}`);
  assert.deepEqual(pageErrors, [], `不应产生 pageerror：${pageErrors.join('\n')}`);
});
