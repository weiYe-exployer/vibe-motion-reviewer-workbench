/** JSX 精确标注 · 打包/安装链路（集成，只读检查，不执行 npm pack）。
 *
 * 目的：确保「安装包形态」也能带上 JSX 精确标注所需的三样东西，避免只在源码
 * 运行下可用：
 *  1. `@babel/parser` 是**生产依赖**（不是仅传递依赖 / devDependency）；
 *  2. `package.json` 的 `files` 覆盖 `dist`（构建期扫描器与浏览器侧 shim 都在里面）；
 *  3. `dist` 里确实有 `server/jsx-manifest.js`、`shared/jsx-manifest.js`、
 *     `preview/jsx-dev-runtime-shim.ts`，且预览 shim 以源码形式保留（交给目标项目编译）。
 *
 * 不运行 `npm pack`：那会触发 `prepack` → 全量构建，耗时且会写磁盘；
 * 这里只核对包声明与已构建产物，等价覆盖「装出来能不能用」的前置条件。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  files?: string[];
};

test('JSX 打包：@babel/parser 是生产依赖，且已安装可解析', () => {
  assert.ok(
    pkg.dependencies?.['@babel/parser'],
    '@babel/parser 必须在 dependencies（构建期扫描依赖它，安装包运行也要能 import）',
  );
  assert.equal(
    pkg.devDependencies?.['@babel/parser'],
    undefined,
    '@babel/parser 不应只声明在 devDependencies',
  );

  const installed = path.join(ROOT, 'node_modules', '@babel', 'parser', 'package.json');
  assert.ok(fs.existsSync(installed), '@babel/parser 未安装');
  const version = JSON.parse(fs.readFileSync(installed, 'utf8')).version as string;
  assert.match(version, /^7\./, `@babel/parser 主版本应为 7，实际 ${version}`);
});

test('JSX 打包：package.json files 覆盖 dist（bin + dist 才会随包发布）', () => {
  const files = pkg.files ?? [];
  assert.ok(files.includes('dist'), `files 必须包含 dist，实际 ${JSON.stringify(files)}`);
  assert.ok(files.includes('bin'), 'files 必须包含 bin（CLI 入口）');
});

test('JSX 打包：dist 内含构建期扫描器、共享纯函数与浏览器侧 shim', () => {
  const expected = [
    'dist/server/jsx-manifest.js',
    'dist/shared/jsx-manifest.js',
    // 浏览器侧必须保持 TSX/TS 源码，由目标项目的 webpack + esbuild-loader 编译，
    // 否则会丢掉 jsxDEV 的源码位置参数。
    'dist/preview/jsx-dev-runtime-shim.ts',
  ];
  for (const rel of expected) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `缺少构建产物：${rel}（先跑 npm run build）`);
    assert.ok(fs.statSync(full).size > 0, `构建产物为空：${rel}`);
  }
});

test('JSX 打包：dist 的 Node 侧用 ESM import @babel/parser，路径指向共享纯函数', () => {
  const file = path.join(ROOT, 'dist/server/jsx-manifest.js');
  const code = fs.readFileSync(file, 'utf8');
  assert.match(code, /from '@babel\/parser'/, 'dist 扫描器应从 @babel/parser 导入');
  assert.match(
    code,
    /from "\.\.\/shared\/jsx-manifest\.js"/,
    'dist 扫描器应引用编译后的共享纯函数（.js）',
  );
});

test('JSX 打包：浏览器侧 shim 用 alias 引真实运行时，复制产物里不残留 .ts/.tsx 说明符', () => {
  const shim = fs.readFileSync(path.join(ROOT, 'dist/preview/jsx-dev-runtime-shim.ts'), 'utf8');
  // shim 通过 webpack alias 指向真实 React 运行时（不能直接 import 'react/jsx-dev-runtime'，
  // 否则会被自己再次 alias，形成自引用）。
  assert.match(shim, /from '@vibe\/real-jsx-dev-runtime'/, 'shim 应导入 alias 化的真实 dev 运行时');
  assert.match(shim, /from '@vibe\/real-jsx-runtime'/, 'shim 应导入 alias 化的真实 prod 运行时');

  // 浏览器侧所有复制过去的文件：相对说明符不得带 .ts/.tsx（webpack 靠 resolve.extensions 解析）。
  const previewDir = path.join(ROOT, 'dist/preview');
  const offenders: string[] = [];
  for (const name of fs.readdirSync(previewDir)) {
    if (!/\.(ts|tsx)$/.test(name)) continue;
    const code = fs.readFileSync(path.join(previewDir, name), 'utf8');
    for (const match of code.matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)) {
      if (/\.tsx?$/.test(match[1])) offenders.push(`${name}: ${match[1]}`);
    }
  }
  assert.deepEqual(offenders, [], `浏览器侧说明符不应带扩展名：${offenders.join(', ')}`);
});
