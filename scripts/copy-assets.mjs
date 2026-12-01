/**
 * 构建产物补齐。
 *
 * tsc 只编译 Node 侧（src/server、src/shared）到 dist/*.js。
 * 浏览器侧（src/preview、src/ui）必须保持 TSX 源码，交给目标项目的
 * webpack + esbuild-loader 编译，否则会丢掉 jsxDEV 的源码位置信息。
 *
 * 关键约束（实测）：源码里写的是 `import ... from '../shared/geometry.ts'`，
 * 直接复制进 dist 后，webpack 在 dist 下找不到 `shared/geometry.ts`
 * （那里只有编译后的 `geometry.js`），打包会报 Module not found。
 * 显式改成 `.js` 也不行：`dist/ui/App.tsx` 本身仍是 TSX，没有 `App.js`。
 *
 * 因此复制后统一把相对路径的 `.ts` / `.tsx` 后缀去掉，交给 webpack 的
 * resolve.extensions（`.ts,.tsx,.web.js,.js,...`）自行解析：
 *   - `../shared/geometry` → `dist/shared/geometry.js`（tsc 产物）
 *   - `../ui/App`          → `dist/ui/App.tsx`（复制过来的源码）
 * 这样 Node 侧与浏览器侧引用的是**同一份逻辑**，但各自取到自己的产物形态。
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

fs.rmSync(path.join(dist, 'preview'), {recursive: true, force: true});
fs.rmSync(path.join(dist, 'ui'), {recursive: true, force: true});

for (const dir of ['preview', 'ui']) {
  fs.cpSync(path.join(root, 'src', dir), path.join(dist, dir), {recursive: true});
}

/** 匹配 `from './x.ts'`、`from "../x.tsx"`、`import('./x.ts')` 三类相对说明符。 */
const RELATIVE_TS_SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]*?)\.tsx?\2/g;

let rewritten = 0;

function rewriteDir(dir) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      rewriteDir(full);
      continue;
    }
    if (!/\.tsx?$/.test(entry.name)) continue;

    const before = fs.readFileSync(full, 'utf8');
    const after = before.replace(RELATIVE_TS_SPECIFIER, (_m, lead, quote, spec) => {
      return `${lead}${quote}${spec}${quote}`;
    });
    if (after !== before) {
      fs.writeFileSync(full, after);
      rewritten += 1;
    }
  }
}

for (const dir of ['preview', 'ui']) {
  rewriteDir(path.join(dist, dir));
}

console.log(`已复制 preview/ 与 ui/ 到 dist/（重写 ${rewritten} 个文件的相对 TS 说明符）`);
