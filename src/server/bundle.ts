import {BundlerInternals, webpack} from '@remotion/bundler';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import type {ProjectContext} from './project.ts';
import {projectHash} from './project.ts';
import {acquireLock} from './lock.ts';
import {scanProject, writeManifest} from './jsx-manifest.ts';

/**
 * 用目标项目自己的 bundler 打一份 development bundle。
 *
 * 为什么不用 bundle()：它把 environment: 'production' 写死了（@remotion/bundler/dist/bundle.js:110），
 * production 下 jsx() 不携带源码位置，源码定位必然失效。
 *
 * 三个实测必须项（见 doc/design.md 阶段 0）：
 *  1. environment: 'development'
 *  2. experiments.lazyCompilation: false  —— 否则产物是 *-lazy-compilation-proxy.bundle.js，静态服务 404
 *  3. esbuild-loader 加 jsxDev: true       —— 否则编译成 jsx() 而非 jsxDEV()，stack 只有 bundle.js 行号
 */

/**
 * 缓存根目录：`~/tmp/vibe-review-cache`。
 *
 * 为什么在 `~/tmp` 而不是 `~/.cache`：用户约定所有临时与中间产物统一放 `~/tmp`，
 * 不散落到 `~/.cache`。staging 与最终 bundle 都在这个目录下，
 * 因此 `rename(staging, outDir)` 仍在同一挂载点，保持原子性（不会 EXDEV）。
 * 旧位置 `~/.cache/vibe-review` 不做删除，只是不再被读写。
 */
export function cacheRoot(): string {
  const dir = path.join(os.homedir(), 'tmp', 'vibe-review-cache');
  fs.mkdirSync(dir, {recursive: true});
  return dir;
}

/** 某项目的缓存目录（未构建时可能不存在）。 */
export function bundleCacheDir(project: ProjectContext): string {
  return path.join(cacheRoot(), projectHash(project));
}

/**
 * 缓存完整性标记。
 *
 * 判定「缓存命中」必须同时满足：`bundle.js` 与 `index.html` 都存在**且非空**，
 * 并且存在本标记文件。标记只在一次成功构建的最后一步写入，
 * 因此「打包到一半崩溃」「只删了 index.html」「两个实例并发写同一目录」
 * 都不会被误认为完整产物（测试设计 §4-11）。
 */
const CACHE_MARKER = '.vibe-review-bundle-complete';

export type BundleResult = {
  outDir: string;
  cached: boolean;
  elapsedMs: number;
};

/** 打包目录内的 JSX 定义 manifest（供运行期与提交复核）。 */
export const JSX_MANIFEST_FILENAME = 'jsx-manifest.json';

/** 缓存目录是否是一次**完整**构建的产物。 */
export function isCompleteBundle(outDir: string): boolean {
  const bundleJs = path.join(outDir, 'bundle.js');
  const indexHtml = path.join(outDir, 'index.html');
  const marker = path.join(outDir, CACHE_MARKER);
  // manifest 必须存在：没有它，`data-vibe-src` 无法解析成定义，
  // 精度会静默降级。把它纳入完整性判定，避免「旧缓存看起来完整」。
  const manifest = path.join(outDir, JSX_MANIFEST_FILENAME);
  return (
    isNonEmptyFile(bundleJs) &&
    isNonEmptyFile(indexHtml) &&
    isNonEmptyFile(marker) &&
    isNonEmptyFile(manifest)
  );
}

function isNonEmptyFile(file: string): boolean {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function workbenchEntry(): string {
  // 运行时 entry 是 TSX，需要和 UI 一起被 esbuild 打进来。
  // 这里直接指向源码，让项目自己的 webpack（含 esbuild-loader）编译它。
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../preview/entry.tsx',
  );
}

/**
 * jsxDEV shim 的路径（浏览器侧 TSX 源码，交给项目自己的 esbuild-loader 编译）。
 *
 * 必须指向**实际运行树**：源码运行是 `<root>/src/preview/…`，
 * 安装包运行是 `<root>/dist/preview/…`（由 copy-assets 复制）。
 */
function jsxDevShimPath(): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../preview/jsx-dev-runtime-shim.ts',
  );
}

/** 真实 React jsx 运行时（shim 内部用它透传），避免自引用。 */
function realJsxRuntimePaths(): {dev: string; prod: string} {
  const resolveFrom = path.dirname(workbenchEntry());
  const requireFrom = createRequire(resolveFrom);
  return {
    dev: requireFrom.resolve('react/jsx-dev-runtime'),
    prod: requireFrom.resolve('react/jsx-runtime'),
  };
}

function addJsxDev(conf: any): any {
  const shim = jsxDevShimPath();
  const real = realJsxRuntimePaths();
  const existingAlias = conf.resolve?.alias ?? {};

  return {
    ...conf,
    experiments: {...conf.experiments, lazyCompilation: false},
    // Studio 的 dev bootstrap 会挂 error overlay 到 Studio 专属容器上，
    // 我们不是 Studio，容器不存在 → 每次启动刷一条 error。
    // 直接把它从 entry 数组里摘掉（它是数组里的 setup-studio 那一项）。
    entry: Array.isArray(conf.entry)
      ? conf.entry.filter((e: string) => !String(e).includes('setup-studio'))
      : conf.entry,
    resolve: {
      ...conf.resolve,
      alias: {
        ...existingAlias,
        // shim 内部透传用（`$` 精确匹配，避免误伤子路径）。
        '@vibe/real-jsx-dev-runtime$': real.dev,
        '@vibe/real-jsx-runtime$': real.prod,
        // 顶替 Remotion 已有的键（**必须是无 `$` 的那个**，它先命中）。
        // 覆盖后，项目源码的 jsxDEV 全部经过我们的 shim；Remotion 的
        // setup-sequence-stack-traces 仍会改写 shim 的 default.jsxDEV，两者叠加。
        'react/jsx-dev-runtime': shim,
      },
    },
    module: {
      ...conf.module,
      rules: (conf.module?.rules ?? []).map((rule: any) => {
        if (!rule?.use) return rule;
        const uses = Array.isArray(rule.use) ? rule.use : [rule.use];
        return {
          ...rule,
          use: uses.map((u: any) =>
            u?.loader && String(u.loader).includes('esbuild-loader')
              ? {
                  ...u,
                  options: {
                    ...u.options,
                    jsxDev: true,
                    // 强制 automatic JSX runtime：被审项目可能没有 tsconfig
                    // （或 tsconfig 里 jsx 不是 react-jsx）。不强制时 esbuild 会
                    // 退回 React.createElement，就收不到 jsxDEV 的第 5 个 source 参数，
                    // 精确标注必然失效。显式给出 tsconfigRaw 覆盖项目设置。
                    tsconfigRaw: JSON.stringify({
                      compilerOptions: {
                        jsx: 'react-jsx',
                        jsxImportSource: 'react',
                        target: 'ES2022',
                        module: 'ESNext',
                      },
                    }),
                    // 默认 esbuild 把非 ASCII 转义成 \uXXXX，产物里搜不到中文原文，
                    // 也让「改了中文文案是否生效」这类核对变得困难。保留原文更可读。
                    charset: 'utf8',
                  },
                }
              : u,
          ),
        };
      }),
    },
  };
}

export async function buildBundle(
  project: ProjectContext,
  opts: {force?: boolean; onProgress?: (p: number) => void} = {},
): Promise<BundleResult> {
  const t0 = Date.now();
  const hash = projectHash(project);
  const outDir = path.join(cacheRoot(), hash);

  if (!opts.force && isCompleteBundle(outDir)) {
    return {outDir, cached: true, elapsedMs: Date.now() - t0};
  }

  // 两个实例（不同 review-dir）可能同时启动同一目标工程：串行化构建。
  const lock = await acquireLock(buildLockPath(hash), {
    purpose: 'bundle-build',
    timeoutMs: 120_000,
  });
  try {
    // 拿到锁后重新检查：等锁期间另一个实例可能已经构建完。
    if (!opts.force && isCompleteBundle(outDir)) {
      return {outDir, cached: true, elapsedMs: Date.now() - t0};
    }

    // 先构建到同父目录下的临时目录，成功后整体换入；崩溃不会留下「看起来完整」的 outDir。
    sweepStaleStaging();
    const staging = path.join(
      cacheRoot(),
      `.staging-${hash}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
    );
    fs.rmSync(staging, {recursive: true, force: true});
    fs.mkdirSync(staging, {recursive: true});

    try {
      const result = await BundlerInternals.webpackConfig({
        entry: workbenchEntry(),
        userDefinedComponent: project.entryPoint,
        outDir: staging,
        environment: 'development',
        bundlerOverride: (f: any) => f,
        webpackOverride: addJsxDev,
        onProgress: (p: number) => opts.onProgress?.(p),
        enableCaching: false,
        remotionRoot: project.dir,
        poll: null,
        extraPlugins: [],
      } as any);

      // webpackConfig 返回 [hash, config]
      const config =
        Array.isArray(result) && typeof result[0] === 'string' ? result[1] : result;

      await new Promise<void>((resolve, reject) => {
        webpack(config as any).run((err: Error | null, stats: any) => {
          if (err) return reject(err);
          if (stats?.hasErrors?.()) {
            return reject(
              new Error(stats.toString({errorsOnly: true, colors: false}).slice(0, 4000)),
            );
          }
          resolve();
        });
      });

      writeIndexHtml(staging, project);
      // 只读扫描源码，生成 JSX 定义 manifest（与 bundle 同目录，随缓存一起失效）。
      // 扫描失败不致命：manifest 为空 → 精度降级为容器锚点，其余功能不受影响。
      try {
        const scan = scanProject({
          projectDir: project.dir,
          entryDir: path.join(project.dir, 'src'),
        });
        writeManifest(scan.manifest, path.join(staging, JSX_MANIFEST_FILENAME));
        if (scan.filesFailed.length > 0) {
          console.warn(
            `[jsx-manifest] ${scan.filesFailed.length} 个文件解析失败（已跳过）：` +
              scan.filesFailed
                .slice(0, 3)
                .map((f) => `${f.file}（${f.message}）`)
                .join('；'),
          );
        }
      } catch (err) {
        // 明确降级，不静默：manifest 缺失会让 isCompleteBundle 判为不完整，
        // 下次启动会重新打包，因此这里只记录并继续写一个空 manifest 兜底。
        console.warn(`[jsx-manifest] 扫描失败，精度将降级：${(err as Error).message}`);
        writeManifest({version: 1, definitions: {}}, path.join(staging, JSX_MANIFEST_FILENAME));
      }
      // 标记最后写：只有它存在，才说明 bundle.js + index.html + manifest 都已就绪。
      fs.writeFileSync(path.join(staging, CACHE_MARKER), `${hash}\n`);

      fs.rmSync(outDir, {recursive: true, force: true});
      fs.renameSync(staging, outDir);
    } catch (err) {
      fs.rmSync(staging, {recursive: true, force: true});
      throw err;
    }

    return {outDir, cached: false, elapsedMs: Date.now() - t0};
  } finally {
    lock.release();
  }
}

/**
 * 构建互斥锁放在 `~/tmp`（应用临时中间文件的约定位置），
 * 不污染缓存目录，也不跨文件系统（锁只是创建/删除，不做 rename）。
 */
function buildLockPath(hash: string): string {
  const dir = path.join(os.homedir(), 'tmp');
  fs.mkdirSync(dir, {recursive: true});
  return path.join(dir, `vibe-review-build-${hash}.lock`);
}

/** 清理崩溃遗留的 staging 目录（超过 10 分钟未修改）。 */
function sweepStaleStaging(): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(cacheRoot());
  } catch {
    return;
  }
  const cutoff = Date.now() - 10 * 60_000;
  for (const name of entries) {
    if (!name.startsWith('.staging-')) continue;
    const full = path.join(cacheRoot(), name);
    try {
      if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, {recursive: true, force: true});
    } catch {
      // 忽略
    }
  }
}

/**
 * dev 模式不产出 index.html，必须自己写。
 * 挂载点 id 必须是 __remotion-studio-container（Internals.getPreviewDomElement 找的就是它）。
 */
function writeIndexHtml(outDir: string, project: ProjectContext): void {
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>审阅 · ${escapeHtml(project.name)}</title>
<style>
  html, body { margin: 0; padding: 0; background: #0b0b0d; color: #e8e2d4; }
  #__remotion-studio-container { width: 100%; height: 100%; }
  #root { width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="__remotion-studio-container" hidden></div>
<div id="root"></div>
<script>
  window.remotion_isStudio = false;
  window.remotion_cwd = ${JSON.stringify(project.dir)};
  window.remotion_rootDir = ${JSON.stringify(project.dir)};
  window.remotion_staticBase = "/public";
  window.remotion_publicDir = ${JSON.stringify(project.publicDir)};
  window.remotion_publicFiles = [];
  window.remotion_envVariables = "{}";
  // 不设 remotion_inputProps：Studio 的解析路径会因此在 Player 外调用 getInputProps()，
  // 而 Player 环境禁止该调用（见 remotion/dist/cjs/config/input-props.js）。
  // 留空即走 defaultProps 分支，正是审阅需要的行为。
  window.remotion_numberOfAudioTags = 24;
  window.remotion_audioLatencyHint = "interactive";
  window.remotion_sampleRate = null;
  window.remotion_isReadOnlyStudio = true;
  window.remotion_studioRuntimeConfig = {};
  window.__VIBE_REVIEW__ = true;
</script>
<script src="/bundle.js"></script>
</body>
</html>`;
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!));
}
