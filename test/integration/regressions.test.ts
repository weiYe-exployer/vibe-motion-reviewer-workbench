/** 结项覆盖补强（总指挥 2026-11-30）：
 *  - 非入口 import 改动后重启，页面呈现新内容（缓存键不能只看入口 mtime）
 *  - 缓存目录缺首页/缺 bundle 后仍能正常启动（不误用不完整产物）
 *  - 非法百分号编码返回 4xx 且服务仍健康
 *  - 默认启动会尝试打开浏览器（用 PATH 替身观测，不依赖真实 GUI）；--no-open 为负向
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {startServer} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {
  freshReviewDir,
  raw,
  api,
  json,
  makeInput,
  MINI,
  FIXTURE,
  TMP,
} from './helpers.ts';
import {prepareFixture, uniqueDir} from '../support/fixtures.ts';

const CLI = path.resolve(import.meta.dirname, '../../bin/vibe-review.mjs');

// ---------------------------------------------------------------- 非入口 import 改动

test('回归：非入口 import 的文件改动后重启，页面必须呈现新内容', async () => {
  // 复制一份 e2e 夹具，注入一个被 entry import 的非入口模块
  const dir = prepareFixture('mini');
  const helperPath = path.join(dir, 'src', 'label.ts');
  const entryPath = path.join(dir, 'src', 'index.tsx');

  fs.writeFileSync(helperPath, 'export const LABEL = "LABEL_VERSION_ONE";\n');
  fs.writeFileSync(
    entryPath,
    `import React from 'react';
import {AbsoluteFill, Composition, registerRoot} from 'remotion';
import {LABEL} from './label';

const Comp: React.FC = () => (
  <AbsoluteFill style={{background: '#000', color: '#fff'}}>
    <div data-testid="label">{LABEL}</div>
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <Composition id="Mini-16x9" component={Comp} durationInFrames={30} fps={30} width={1920} height={1080} />
);
registerRoot(Root);
`,
  );

  const reviewA = freshReviewDir('regr-nonentry-a');
  const first = await startServer(resolveProject(dir, {reviewDir: reviewA}), {
    port: 0,
    onLog: () => {},
  });
  let firstBundle: string;
  try {
    const res = await raw(first.port, {path: '/bundle.js'});
    assert.equal(res.status, 200);
    firstBundle = res.body;
    assert.match(firstBundle, /LABEL_VERSION_ONE/, '首轮 bundle 未包含非入口模块内容');
  } finally {
    first.close();
  }

  // 只改非入口文件（入口 mtime 不变）
  const entryMtimeBefore = fs.statSync(entryPath).mtimeMs;
  fs.writeFileSync(helperPath, 'export const LABEL = "LABEL_VERSION_TWO";\n');
  const entryMtimeAfter = fs.statSync(entryPath).mtimeMs;
  assert.equal(entryMtimeAfter, entryMtimeBefore, '前提：入口文件 mtime 未变');

  const reviewB = freshReviewDir('regr-nonentry-b');
  const second = await startServer(resolveProject(dir, {reviewDir: reviewB}), {
    port: 0,
    onLog: () => {},
  });
  try {
    const res = await raw(second.port, {path: '/bundle.js'});
    assert.equal(res.status, 200);
    assert.match(res.body, /LABEL_VERSION_TWO/, '非入口改动后重启仍返回旧 bundle（缓存键未覆盖依赖）');
    assert.doesNotMatch(res.body, /LABEL_VERSION_ONE/);
  } finally {
    second.close();
  }
});

// ---------------------------------------------------------------- 缓存缺首页 / 缺 bundle

test('回归：缓存目录缺 index.html 后重启，必须重新打包并正常启动', async () => {
  const review = freshReviewDir('regr-cache-noindex');
  const project = resolveProject(FIXTURE, {reviewDir: review});

  const first = await startServer(project, {port: 0, onLog: () => {}});
  const outDir = await cacheDirOf(first.port);
  first.close();
  assert.ok(outDir, '未找到缓存目录');

  fs.rmSync(path.join(outDir, 'index.html'), {force: true});

  const second = await startServer(resolveProject(FIXTURE, {reviewDir: review}), {
    port: 0,
    onLog: () => {},
  });
  try {
    const index = await raw(second.port, {path: '/'});
    assert.equal(index.status, 200, '缺首页的缓存被误用，重启后首页 404');
    assert.match(index.body, /<html/i);
    assert.ok(fs.existsSync(path.join(outDir, 'index.html')), '重启后未补齐 index.html');
  } finally {
    second.close();
  }
});

test('回归：缓存目录缺 bundle.js 后重启，必须重新打包并正常启动', async () => {
  const review = freshReviewDir('regr-cache-nobundle');
  const first = await startServer(resolveProject(FIXTURE, {reviewDir: review}), {
    port: 0,
    onLog: () => {},
  });
  const outDir = await cacheDirOf(first.port);
  first.close();
  assert.ok(outDir);

  fs.rmSync(path.join(outDir, 'bundle.js'), {force: true});

  const second = await startServer(resolveProject(FIXTURE, {reviewDir: review}), {
    port: 0,
    onLog: () => {},
  });
  try {
    const bundle = await raw(second.port, {path: '/bundle.js'});
    assert.equal(bundle.status, 200, '缺 bundle.js 的缓存被误用');
    assert.ok(bundle.body.length > 1000);
  } finally {
    second.close();
  }
});

/** 从服务进程读缓存目录：用实现导出的 `bundleCacheDir`，不硬编码缓存根。 */
async function cacheDirOf(_port: number): Promise<string | null> {
  const {bundleCacheDir} = await import('../../src/server/bundle.ts');
  const project = resolveProject(FIXTURE, {reviewDir: freshReviewDir('regr-hash-probe')});
  const dir = bundleCacheDir(project);
  return fs.existsSync(dir) ? dir : null;
}

// ---------------------------------------------------------------- 非法百分号编码

test('回归：非法百分号编码返回 4xx，且服务随后仍健康', async () => {
  const s = await import('./helpers.ts').then((m) => m.startTestServer('regr-bad-percent'));
  try {
    for (const bad of ['/%E0%A4%A', '/public/%E0%A4%A', '/api/%zz', '/%']) {
      const r = await raw(s.port, {path: bad});
      assert.ok(
        r.status >= 400 && r.status < 500,
        `${bad} 返回 ${r.status}，期望 4xx`,
      );
      assert.doesNotMatch(r.body, /root:|ENOENT/);
    }
    // 服务仍健康
    const health = await raw(s.port, {path: '/api/health'});
    assert.equal(health.status, 200);
    const meta = await api(s, 'GET', '/api/meta');
    assert.equal(meta.status, 200);
    // 写操作仍可用
    const created = await api(s, 'POST', '/api/feedback', makeInput({text: '坏编码后仍可写'}));
    assert.equal(created.status, 200);
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- 浏览器自动打开（可观测替身）

type CliRun = {code: number | null; stdout: string; stderr: string};

/** 在唯一目录放一个假 `open`，记录被调用时的参数；PATH 前置后启动 CLI。 */
async function runCliWithFakeOpener(args: string[], timeoutMs = 90000): Promise<{
  run: CliRun;
  openCalls: string[];
}> {
  const binDir = uniqueDir('fake-open-bin');
  const logFile = path.join(binDir, 'open-calls.log');
  const fakeOpen = path.join(binDir, 'open');
  fs.writeFileSync(
    fakeOpen,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "${logFile}"\nexit 0\n`,
    {mode: 0o755},
  );

  const child = spawn(process.execPath, [CLI, ...args], {
    env: {...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}`, TMPDIR: TMP},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (c) => (stdout += c));
  child.stderr.on('data', (c) => (stderr += c));

  const url = await new Promise<string>((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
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
        reject(new Error(`CLI 超时\n${stdout}\n${stderr}`));
      }
    }, 100);
  });

  // 打开器是 detached 子进程，写日志的时刻不确定：轮询等待而不是固定 sleep。
  // 正向用例最多等 5s；负向用例（--no-open）在 1.5s 无日志后判定为「没调用」。
  const expectOpen = !args.includes('--no-open');
  const waitMs = expectOpen ? 5000 : 1500;
  const readCalls = () =>
    fs.existsSync(logFile)
      ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean)
      : [];
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline && readCalls().length === 0) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const openCalls = readCalls();

  child.kill('SIGINT');
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  void url;
  return {run: {code, stdout, stderr}, openCalls};
}

test('验收：默认启动会尝试打开浏览器（PATH 替身可观测，不依赖真实 GUI）', async () => {
  const review = freshReviewDir('regr-open-default');
  const {openCalls} = await runCliWithFakeOpener([
    FIXTURE,
    '--review-dir',
    review,
    '--port',
    '0',
  ]);
  assert.equal(openCalls.length, 1, `期望打开浏览器 1 次，实际 ${openCalls.length} 次`);
  assert.match(openCalls[0], /http:\/\/127\.0\.0\.1:\d+/);
});

test('验收负向：--no-open 不调用浏览器打开器', async () => {
  const review = freshReviewDir('regr-open-noopen');
  const {openCalls} = await runCliWithFakeOpener([
    FIXTURE,
    '--review-dir',
    review,
    '--no-open',
    '--port',
    '0',
  ]);
  assert.equal(openCalls.length, 0, `--no-open 仍调用了打开器：${openCalls.join(' | ')}`);
});
