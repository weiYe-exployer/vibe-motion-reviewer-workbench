/** JSX 定义 manifest（集成）：构建期只读扫描、HTTP 只读端点、缓存与打包链路。
 *
 * 覆盖审计点名的「路径 / 缓存 / 包安装」三条链路：
 *  - manifest 端点只读、Host 校验、键全部是项目相对路径；
 *  - 缓存：命中时 manifest 仍在；改任一源码 → 缓存键变化 → 重新扫描；
 *  - 打包产物里 manifest 与 bundle 同目录，且 `isCompleteBundle` 把它算作完整性一部分；
 *  - 只读：扫描不写被审项目（src/ 哈希不变）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startServer} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {isCompleteBundle, JSX_MANIFEST_FILENAME, bundleCacheDir} from '../../src/server/bundle.ts';
import {prepareFixture, uniqueDir} from '../support/fixtures.ts';
import {freshReviewDir, hashTree, raw} from './helpers.ts';

/** 带 JSX 宿主元素的夹具：一个 map 生成的重复 <rect>，用于验证「同一文件多处定义」。 */
function makeJsxFixture(): {dir: string; entry: string} {
  const dir = prepareFixture('mini');
  const entry = path.join(dir, 'src', 'index.tsx');
  fs.writeFileSync(
    entry,
    `import React from 'react';
import {AbsoluteFill, Composition, registerRoot} from 'remotion';

const Teeth: React.FC = () => (
  <svg width={100} height={100}>
    {[0, 1, 2].map((i) => (
      <rect key={i} x={i * 10} y={0} width={8} height={8} fill="#f90" />
    ))}
    <circle cx={50} cy={50} r={10} fill="#09f" />
  </svg>
);

const Comp: React.FC = () => (
  <AbsoluteFill style={{background: '#000'}}>
    <Teeth />
  </AbsoluteFill>
);

export const Root: React.FC = () => (
  <Composition id="Jsx-16x9" component={Comp} durationInFrames={30} fps={30} width={1920} height={1080} />
);
registerRoot(Root);
`,
  );
  return {dir, entry};
}

async function withServer<T>(
  dir: string,
  reviewDir: string,
  fn: (ctx: {port: number; url: string; bundleDir: string; cached: boolean}) => Promise<T>,
): Promise<T> {
  const logs: string[] = [];
  const handle = await startServer(resolveProject(dir, {reviewDir}), {
    port: 0,
    onLog: (m) => logs.push(m),
  });
  try {
    const project = resolveProject(dir, {reviewDir});
    return await fn({
      port: handle.port,
      url: handle.url,
      bundleDir: bundleCacheDir(project),
      cached: logs.some((l) => l.startsWith('命中缓存')),
    });
  } finally {
    handle.close();
  }
}

test('JSX manifest：GET /api/jsx-manifest 返回定义表，键为项目相对路径且含 map 生成的 rect', async () => {
  const {dir} = makeJsxFixture();
  const reviewDir = freshReviewDir('jsx-manifest-get');
  await withServer(dir, reviewDir, async ({port}) => {
    const res = await raw(port, {path: '/api/jsx-manifest'});
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    const body = JSON.parse(res.body) as {
      version: number;
      definitions: Record<string, {file: string; tagName: string; start: {line: number; column: number}}>;
    };
    assert.equal(body.version, 1);
    const keys = Object.keys(body.definitions);
    assert.ok(keys.length >= 3, `定义过少：${keys.length}`);

    for (const [key, def] of Object.entries(body.definitions)) {
      assert.equal(key, `${def.file}:${def.start.line}:${def.start.column}`, '键必须与 file/start 自洽');
      assert.ok(!def.file.startsWith('/'), `file 不得是绝对路径：${def.file}`);
      assert.ok(!def.file.includes('node_modules'), `file 不得指向 node_modules：${def.file}`);
      assert.ok(!def.file.split('/').includes('..'), `file 不得越界：${def.file}`);
    }

    const rects = Object.values(body.definitions).filter((d) => d.tagName === 'rect');
    assert.equal(rects.length, 1, '同一处 <rect> 源码只应有一条定义（map 生成共享定义）');
    const circles = Object.values(body.definitions).filter((d) => d.tagName === 'circle');
    assert.equal(circles.length, 1);
  });
});

test('JSX manifest：只读端点——带同源 Origin 的写方法 405，无 Origin 的写方法被 403 挡住，Host 伪造 403', async () => {
  const {dir} = makeJsxFixture();
  const reviewDir = freshReviewDir('jsx-manifest-methods');
  await withServer(dir, reviewDir, async ({port}) => {
    const origin = `http://127.0.0.1:${port}`;
    for (const method of ['POST', 'PUT', 'DELETE']) {
      // 同源写请求：先过 Origin 闸，再被端点自身拒绝（405）。
      const res = await raw(port, {
        path: '/api/jsx-manifest',
        method,
        headers: {origin, host: `127.0.0.1:${port}`},
      });
      assert.equal(res.status, 405, `${method}（同源）应 405`);
      // 无 Origin：写操作在 Origin 闸就被拒（403），同样不落盘。
      const noOrigin = await raw(port, {path: '/api/jsx-manifest', method});
      assert.equal(noOrigin.status, 403, `${method}（无 Origin）应 403`);
    }
    const forged = await raw(port, {
      path: '/api/jsx-manifest',
      headers: {host: 'evil.example'},
    });
    assert.equal(forged.status, 403);
    assert.doesNotMatch(forged.body, /Act2|index\.tsx/, '403 响应不得泄露定义内容');
  });
});

test('JSX manifest：扫描只读——被审项目 src/ 哈希不变', async () => {
  const {dir} = makeJsxFixture();
  const before = hashTree(path.join(dir, 'src'));
  const reviewDir = freshReviewDir('jsx-manifest-readonly');
  await withServer(dir, reviewDir, async ({port}) => {
    assert.equal((await raw(port, {path: '/api/jsx-manifest'})).status, 200);
  });
  assert.deepEqual(hashTree(path.join(dir, 'src')), before, '被审项目 src/ 被写入');
});

test('JSX manifest：与 bundle 同目录，且纳入 isCompleteBundle 完整性判定', async () => {
  const {dir} = makeJsxFixture();
  const reviewDir = freshReviewDir('jsx-manifest-bundle');
  await withServer(dir, reviewDir, async ({bundleDir}) => {
    const manifestPath = path.join(bundleDir, JSX_MANIFEST_FILENAME);
    assert.ok(fs.existsSync(manifestPath), `manifest 不在 bundle 目录：${manifestPath}`);
    assert.ok(fs.existsSync(path.join(bundleDir, 'bundle.js')));
    assert.ok(isCompleteBundle(bundleDir), '含 manifest 的完整产物应判为完整');

    // 删掉 manifest → 不再视为完整（否则旧缓存会让精度静默降级）
    const backup = fs.readFileSync(manifestPath);
    fs.rmSync(manifestPath);
    assert.equal(isCompleteBundle(bundleDir), false, '缺 manifest 不得判为完整');
    fs.writeFileSync(manifestPath, backup);
    assert.equal(isCompleteBundle(bundleDir), true);
  });
});

test('JSX manifest：同项目重启命中缓存，manifest 仍在且内容一致', async () => {
  const {dir} = makeJsxFixture();
  const reviewDir = freshReviewDir('jsx-manifest-cache');
  let firstBody = '';
  await withServer(dir, reviewDir, async ({port, bundleDir, cached}) => {
    assert.equal(cached, false, '首次启动不应命中缓存');
    firstBody = (await raw(port, {path: '/api/jsx-manifest'})).body;
    assert.ok(fs.existsSync(path.join(bundleDir, JSX_MANIFEST_FILENAME)));
  });

  await withServer(dir, reviewDir, async ({port, cached}) => {
    assert.equal(cached, true, '同项目同源码重启应命中缓存');
    const body = (await raw(port, {path: '/api/jsx-manifest'})).body;
    assert.equal(body, firstBody, '命中缓存时 manifest 内容应完全一致');
  });
});

test('JSX manifest：改一个非入口源码 → 缓存键变化、重新打包、定义随源码更新', async () => {
  const {dir, entry} = makeJsxFixture();
  const reviewDir = freshReviewDir('jsx-manifest-invalidate');
  let beforeKeys: string[] = [];
  await withServer(dir, reviewDir, async ({port, cached}) => {
    assert.equal(cached, false);
    const body = JSON.parse((await raw(port, {path: '/api/jsx-manifest'})).body);
    beforeKeys = Object.keys(body.definitions);
    assert.ok(beforeKeys.length > 0);
  });

  // 在入口顶部插入两行注释：所有定义的行号整体下移 → 键全变（且源码确实改了）
  const original = fs.readFileSync(entry, 'utf8');
  fs.writeFileSync(entry, `// injected line 1\n// injected line 2\n${original}`);

  await withServer(dir, reviewDir, async ({port, cached}) => {
    assert.equal(cached, false, '源码改动后不应命中旧缓存');
    const body = JSON.parse((await raw(port, {path: '/api/jsx-manifest'})).body);
    const afterKeys = Object.keys(body.definitions);
    assert.ok(afterKeys.length > 0);
    for (const key of beforeKeys) {
      assert.ok(!afterKeys.includes(key), `旧键 ${key} 仍存在，manifest 未随源码重建`);
    }
    // 新键的行号都应比旧键大（整体下移 2 行）
    const minBefore = Math.min(...beforeKeys.map((k) => Number(k.split(':')[1])));
    const minAfter = Math.min(...afterKeys.map((k) => Number(k.split(':')[1])));
    assert.equal(minAfter, minBefore + 2, `行号应整体下移 2 行：${minBefore} → ${minAfter}`);
  });
});

test('JSX manifest：缓存目录不落在被审项目内（写入面隔离）', async () => {
  const {dir} = makeJsxFixture();
  const reviewDir = freshReviewDir('jsx-manifest-isolation');
  await withServer(dir, reviewDir, async ({bundleDir}) => {
    const rel = path.relative(dir, bundleDir);
    assert.ok(
      rel.startsWith('..') || path.isAbsolute(rel),
      `缓存目录落在被审项目内：${bundleDir}`,
    );
  });
  assert.equal(
    fs.existsSync(path.join(dir, 'jsx-manifest.json')),
    false,
    'manifest 不得写进被审项目根',
  );
});
