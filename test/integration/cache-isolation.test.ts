/** 结项复验：显式入口与工作台代码变更的缓存隔离。
 *
 * 三个独立回归：
 *  1. 同一项目切换 `--entry` 依次启动，画面内容必须不同（缓存不能按项目目录混用）。
 *  2. 同一项目同一入口重复启动，应命中缓存（不重复打包）——防「一律不缓存」的过度修正。
 *  3. 缓存产物不落在被审项目目录内（写入面隔离）。
 *
 * 不依赖具体缓存根路径：通过「产物内容」与「目录副作用」观察。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startServer} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {prepareFixture, uniqueDir} from '../support/fixtures.ts';
import {freshReviewDir, raw} from './helpers.ts';

/** 造一个含两个入口的项目：各自渲染不同标记文本。 */
function makeTwoEntryProject(): {dir: string; entryA: string; entryB: string} {
  const dir = prepareFixture('mini');
  const entryA = path.join(dir, 'src', 'a.tsx');
  const entryB = path.join(dir, 'src', 'b.tsx');

  const makeEntry = (id: string, marker: string) => `import React from 'react';
import {AbsoluteFill, Composition, registerRoot} from 'remotion';

const Comp: React.FC = () => (
  <AbsoluteFill style={{background: '#000', color: '#fff'}}>
    <div data-testid="marker">${marker}</div>
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <Composition id="${id}" component={Comp} durationInFrames={30} fps={30} width={1920} height={1080} />
);
registerRoot(Root);
`;

  fs.writeFileSync(entryA, makeEntry('EntryA-16x9', 'ENTRY_MARKER_ALPHA'));
  fs.writeFileSync(entryB, makeEntry('EntryB-16x9', 'ENTRY_MARKER_BETA'));
  // 删掉默认入口，强制走 --entry
  fs.rmSync(path.join(dir, 'src', 'index.tsx'), {force: true});
  return {dir, entryA, entryB};
}

test('回归：同一项目依次用两个不同 --entry 启动，画面内容必须不同', async () => {
  const {dir, entryA, entryB} = makeTwoEntryProject();

  const runWith = async (entry: string, name: string) => {
    const review = freshReviewDir(`regr-entry-${name}`);
    const project = resolveProject(dir, {reviewDir: review, entry});
    const handle = await startServer(project, {port: 0, onLog: () => {}});
    try {
      const bundle = await raw(handle.port, {path: '/bundle.js'});
      assert.equal(bundle.status, 200);
      return bundle.body;
    } finally {
      handle.close();
    }
  };

  const alpha = await runWith(entryA, 'a');
  assert.match(alpha, /ENTRY_MARKER_ALPHA/, '入口 A 的 bundle 未包含 A 的内容');

  const beta = await runWith(entryB, 'b');
  assert.match(beta, /ENTRY_MARKER_BETA/, '入口 B 的 bundle 未包含 B 的内容');
  assert.doesNotMatch(beta, /ENTRY_MARKER_ALPHA/, '入口 B 复用了入口 A 的缓存产物');
});

test('回归：同一项目同一入口重复启动应命中缓存（不重复打包）', async () => {
  const {dir, entryA} = makeTwoEntryProject();

  const first = await startServer(resolveProject(dir, {reviewDir: freshReviewDir('regr-cache-1'), entry: entryA}), {
    port: 0,
    onLog: () => {},
  });
  first.close();

  // 第二次启动不应再打印「打包完成」（只有命中缓存或重打包两种日志）
  const logs: string[] = [];
  const second = await startServer(
    resolveProject(dir, {reviewDir: freshReviewDir('regr-cache-2'), entry: entryA}),
    {port: 0, onLog: (m) => logs.push(m)},
  );
  try {
    assert.ok(
      logs.some((l) => /命中缓存/.test(l)),
      `同一入口第二次启动未命中缓存，日志：${logs.join(' | ')}`,
    );
  } finally {
    second.close();
  }
});

test('回归：缓存产物不落在被审项目目录内（写入面隔离）', async () => {
  const {dir, entryA} = makeTwoEntryProject();
  const before = new Set(
    fs.readdirSync(dir, {recursive: true} as any).map((p) => String(p)),
  );

  const review = freshReviewDir('regr-cache-location');
  const handle = await startServer(resolveProject(dir, {reviewDir: review, entry: entryA}), {
    port: 0,
    onLog: () => {},
  });
  handle.close();

  const after = fs
    .readdirSync(dir, {recursive: true} as any)
    .map((p) => String(p))
    .filter((p) => !before.has(p));

  const stray = after.filter((p) => !p.startsWith('review/'));
  assert.deepEqual(stray, [], `缓存/中间产物写进了被审项目：${stray.join(', ')}`);
});

test('回归：显式入口的文件内容变化后重启，必须重新打包', async () => {
  const {dir, entryA} = makeTwoEntryProject();

  const first = await startServer(resolveProject(dir, {reviewDir: freshReviewDir('regr-entry-mut-1'), entry: entryA}), {
    port: 0,
    onLog: () => {},
  });
  const firstBundle = (await raw(first.port, {path: '/bundle.js'})).body;
  first.close();
  assert.match(firstBundle, /ENTRY_MARKER_ALPHA/);

  fs.writeFileSync(
    entryA,
    fs.readFileSync(entryA, 'utf8').replace('ENTRY_MARKER_ALPHA', 'ENTRY_MARKER_ALPHA_V2'),
  );

  const second = await startServer(resolveProject(dir, {reviewDir: freshReviewDir('regr-entry-mut-2'), entry: entryA}), {
    port: 0,
    onLog: () => {},
  });
  try {
    const secondBundle = (await raw(second.port, {path: '/bundle.js'})).body;
    assert.match(secondBundle, /ENTRY_MARKER_ALPHA_V2/, '入口内容改动后仍返回旧 bundle');
    assert.doesNotMatch(secondBundle, /ENTRY_MARKER_ALPHA(?![_A-Z])/, '旧标记仍在，缓存未失效');
  } finally {
    second.close();
  }
});
