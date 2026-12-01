/** 目标项目的路径与身份。所有文件读写都从这里推导，避免散落。
 *
 * R1 / Q2 / Q3 / Q4 / Q17：
 * - `reviewDir` 可被 `--review-dir` 或 `VIBE_REVIEW_DIR` 覆盖，默认 `<project>/review`。
 * - 入口发现：`--entry` > `src/index.{tsx,ts,jsx,js}` > `remotion.config.ts` 的 `setEntryPoint`。
 * - `review/` 是受控输出目录，不属于「源码」（Q17）。
 */

import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

export type ProjectContext = {
  dir: string;
  name: string;
  entryPoint: string;
  publicDir: string;
  /** 受控输出目录（可被 --review-dir / VIBE_REVIEW_DIR 覆盖）。 */
  reviewDir: string;
  feedbackJson: string;
  feedbackMd: string;
  cropsDir: string;
  /** 时间轴 JSON 路径；文件不存在时为空闲状态，不报错。 */
  timelineJson: string;
  /** 服务实例租约锁。 */
  serverLock: string;
  /** 每次写入的互斥锁。 */
  writeLock: string;
};

export type ResolveOptions = {
  /** 显式入口（--entry）。 */
  entry?: string;
  /** review 输出目录（--review-dir）。 */
  reviewDir?: string;
  /** 时间轴文件（--timeline）。 */
  timeline?: string;
  /** 环境变量来源，缺省 process.env。 */
  env?: NodeJS.ProcessEnv;
};

const ENTRY_CANDIDATES = [
  'src/index.tsx',
  'src/index.ts',
  'src/index.jsx',
  'src/index.js',
];

export function resolveProject(input: string, options: ResolveOptions = {}): ProjectContext {
  if (typeof input !== 'string' || input.length === 0) {
    throw new Error('缺少项目目录参数');
  }
  const dir = path.resolve(input);
  if (!fs.existsSync(dir)) {
    throw new Error(`项目目录不存在：${dir}`);
  }
  if (!fs.statSync(dir).isDirectory()) {
    throw new Error(`不是目录：${dir}`);
  }

  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`不是 Remotion 项目（缺 package.json）：${dir}`);
  }

  const entryPoint = findEntryPoint(dir, options.entry);

  const name = (() => {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {name?: unknown};
      return typeof parsed.name === 'string' && parsed.name.length > 0
        ? parsed.name
        : path.basename(dir);
    } catch {
      return path.basename(dir);
    }
  })();

  const env = options.env ?? process.env;
  const reviewOverride = options.reviewDir ?? env.VIBE_REVIEW_DIR;
  const reviewDir = reviewOverride
    ? path.resolve(reviewOverride)
    : path.join(dir, 'review');

  // 默认路径与显式路径都要校验：默认的 review/ 若被换成指向源码的符号链接同样要拒。
  assertReviewDirOutsideSource(dir, entryPoint, reviewDir);

  const paths = {
    feedbackJson: path.join(reviewDir, 'feedback.json'),
    feedbackMd: path.join(reviewDir, 'feedback.md'),
    writeLock: path.join(reviewDir, '.feedback.lock'),
    serverLock: path.join(reviewDir, '.server.lock'),
  };
  assertContainedOutputFiles(reviewDir, Object.values(paths));

  const timelineJson = options.timeline
    ? path.resolve(options.timeline)
    : path.join(reviewDir, 'timeline.json');

  return {
    dir,
    name,
    entryPoint,
    publicDir: path.join(dir, 'public'),
    reviewDir,
    feedbackJson: paths.feedbackJson,
    feedbackMd: paths.feedbackMd,
    cropsDir: path.join(reviewDir, 'crops'),
    timelineJson,
    serverLock: paths.serverLock,
    writeLock: paths.writeLock,
  };
}

function findEntryPoint(dir: string, explicit?: string): string {
  if (explicit) {
    const resolved = path.resolve(explicit);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error(`--entry 指定的入口不存在：${resolved}`);
    }
    return resolved;
  }

  const found = ENTRY_CANDIDATES.map((c) => path.join(dir, c)).find((p) =>
    fs.existsSync(p),
  );
  if (found) return found;

  const fromConfig = readEntryFromRemotionConfig(dir);
  if (fromConfig) return fromConfig;

  throw new Error(
    `找不到 Remotion 入口。期望其一：${ENTRY_CANDIDATES.join(' / ')}（在 ${dir}），或 remotion.config.ts 的 setEntryPoint`,
  );
}

/** 从 remotion.config.ts 抓 `setEntryPoint('...')` / `setEntryPoint("...")` 的字面量。 */
function readEntryFromRemotionConfig(dir: string): string | null {
  const candidates = ['remotion.config.ts', 'remotion.config.js', 'remotion.config.mjs'];
  for (const file of candidates) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) continue;
    let source: string;
    try {
      source = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const match = /setEntryPoint\s*\(\s*(['"`])([^'"`]+)\1\s*\)/.exec(source);
    if (!match) continue;
    const resolved = path.resolve(dir, match[2]);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }
  return null;
}

/**
 * 按项目路径 + **全部本地源码**的 mtime/size + **本次实际入口** + 工作台自身身份
 * 生成缓存键。
 *
 * 为什么不能只看入口：项目通常 `import` 大量非入口文件（组件、timeline、样式），
 * 只改 `src/episode/X.tsx` 时入口 mtime 不变，旧键会命中旧 bundle，
 * 评审者看到的是**旧画面**却以为在看新版本（测试设计 §4-1，P0）。
 *
 * 为什么还要把 entryPoint 单独计入：同一项目可能用两个不同的 `--entry`
 * （例如成片入口与素材预览入口）。若入口文件恰好在遍历边界之外（被跳过目录、
 * 超过深度/数量上限、或不是源码扩展名），只靠遍历就会让两个入口共用同一键，
 * 切入口后复用上一个入口的画面。因此**显式入口无条件参与身份**。
 *
 * 为什么还要混入工作台身份：缓存里装的是「本工作台的 preview 运行时 + UI」，
 * 工作台代码或 Remotion/浏览器实现变了而项目没变时，旧 bundle 同样不该复用。
 */
export function projectHash(project: ProjectContext): string {
  const h = crypto.createHash('md5');
  h.update(project.dir);
  h.update(`\u0000entry:${path.resolve(project.entryPoint)}`);
  h.update(`\u0000workbench:${workbenchIdentity()}`);
  // 入口文件的内容/时间也必须算进去，即使它落在遍历边界之外。
  h.update(`\u0000entryStat:${statSignature(project.entryPoint)}`);

  const files = collectSourceFiles(project.dir);
  if (files === null) {
    // 文件数超限：保守失效，避免用旧产物冒充新代码。
    h.update(`overflow:${Date.now()}`);
    return h.digest('hex').slice(0, 16);
  }

  for (const file of files) {
    try {
      const stat = fs.statSync(file);
      h.update(`${file}:${stat.mtimeMs}:${stat.size}`);
    } catch {
      h.update(`${file}:missing`);
    }
  }
  return h.digest('hex').slice(0, 16);
}

/**
 * 工作台自身身份：**实际运行树**里会被打进 bundle 的代码 + 版本元数据。
 *
 * 缓存产物里装着「本工作台的 preview 运行时 + UI」，它们变化时项目源码可能没变，
 * 但旧 bundle 会继续跑旧 UI。身份必须覆盖两种运行形态：
 *
 *  - **源码运行**（`node bin/vibe-review.mjs`，经 tsx/类型剥离直接加载 `src/server/*.ts`）：
 *    浏览器侧代码在 `<root>/src/preview` 与 `<root>/src/ui`，共享模块在 `<root>/src/shared`。
 *  - **安装包运行**（`npm i -g` 后执行 `vibe-review`）：包内 `files` 只有 `bin` 与 `dist`，
 *    **没有 `src`**；浏览器侧代码以 TSX 源码形式复制在 `<root>/dist/preview`、`<root>/dist/ui`，
 *    共享模块是编译后的 `<root>/dist/shared/*.js`，Node 侧是 `<root>/dist/server/*.js`。
 *
 * 因此这里按 `import.meta.url` 判断实际运行树：自身位于 `src/server/` 就取 `src/`，
 * 位于 `dist/server/` 就取 `dist/`。再叠加包版本与关键依赖版本，
 * 覆盖「同目录原地升级」——那种情况下文件树路径不变，只能靠版本元数据区分。
 */
function computeWorkbenchIdentity(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, '..', '..');
  const runningDirName = path.basename(path.dirname(here)); // 'src' | 'dist'
  const codeRoot = path.join(root, runningDirName);

  const h = crypto.createHash('md5');
  h.update(`root:${root}`);
  h.update(`\u0000running:${runningDirName}`);

  // 覆盖浏览器实际源码（preview/ui）+ 共享模块 + 服务端构建逻辑。
  const files = collectSourceFiles(codeRoot);
  if (files === null) {
    h.update('\u0000overflow');
    return h.digest('hex').slice(0, 16);
  }
  for (const file of files) {
    h.update(`\u0000${path.relative(root, file)}:${statSignature(file)}`);
  }

  // 版本元数据：同目录升级时文件树路径不变，靠它区分。
  h.update(`\u0000pkg:${readPackageVersion(path.join(root, 'package.json'))}`);
  for (const dep of IDENTITY_DEPENDENCIES) {
    h.update(`\u0000dep:${dep}:${readDependencyVersion(root, dep)}`);
  }

  return h.digest('hex').slice(0, 16);
}

/**
 * 影响产物内容的依赖。Remotion 决定浏览器运行时与 JSX 编译行为，
 * React 决定 UI 运行时；版本不一致会改变产物语义。
 */
const IDENTITY_DEPENDENCIES = [
  'remotion',
  '@remotion/player',
  '@remotion/bundler',
  'react',
  'react-dom',
] as const;

function readPackageVersion(file: string): string {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {version?: unknown};
    return typeof parsed.version === 'string' ? parsed.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * 读依赖实际安装版本：优先工作台自身的 `node_modules`，
 * 其次从工作台根向上找（monorepo 场景），最后退化为 `package.json` 声明值。
 */
function readDependencyVersion(root: string, name: string): string {
  let current = root;
  for (let depth = 0; depth < 6; depth++) {
    const candidate = path.join(current, 'node_modules', name, 'package.json');
    if (fs.existsSync(candidate)) return readPackageVersion(candidate);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return (
      pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? 'absent'
    );
  } catch {
    return 'absent';
  }
}

let workbenchIdentityCache: string | null = null;

/** 惰性计算：避免在模块初始化阶段访问尚未初始化的常量（TDZ）。 */
function workbenchIdentity(): string {
  if (workbenchIdentityCache === null) {
    workbenchIdentityCache = computeWorkbenchIdentity();
  }
  return workbenchIdentityCache;
}

/** 供自检/诊断：当前运行形态与身份取值来源。 */
export function workbenchIdentityInfo(): {
  identity: string;
  runningDir: string;
  codeRoot: string;
  packageVersion: string;
} {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, '..', '..');
  const runningDirName = path.basename(path.dirname(here));
  return {
    identity: workbenchIdentity(),
    runningDir: runningDirName,
    codeRoot: path.join(root, runningDirName),
    packageVersion: readPackageVersion(path.join(root, 'package.json')),
  };
}

function statSignature(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return 'missing';
  }
}

/** 缓存键只关心这些扩展名。 */
const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.json',
]);

/** 不参与哈希的目录（依赖、构建产物、素材、受控输出、VCS）。 */
const SKIP_DIRS = new Set([
  'node_modules',
  'out',
  'dist',
  'build',
  '.git',
  '.cache',
  '.remotion',
  'review',
  'public',
  'raw-assets',
]);

const MAX_HASHED_FILES = 5000;
const MAX_DEPTH = 12;

/**
 * 收集源码文件（排序后返回，保证同一工程得到同一键）。
 * 返回 null 表示超过文件数上限，调用方应保守失效。
 */
function collectSourceFiles(root: string): string[] | null {
  const out: string[] = [];
  const stack: Array<{dir: string; depth: number}> = [{dir: root, depth: 0}];

  while (stack.length > 0) {
    const {dir, depth} = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, {withFileTypes: true});
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (entry.name.startsWith('.')) continue;
        if (depth + 1 > MAX_DEPTH) continue;
        stack.push({dir: full, depth: depth + 1});
        continue;
      }
      if (!entry.isFile()) continue;
      if (!SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      out.push(full);
      if (out.length > MAX_HASHED_FILES) return null;
    }
  }

  out.sort();
  return out;
}

export function ensureReviewDirs(project: ProjectContext): void {
  for (const d of [project.reviewDir, project.cropsDir]) {
    fs.mkdirSync(d, {recursive: true});
  }
}

/**
 * `--review-dir` 边界校验（R1 / R6 / R7 审计修订）。
 *
 * 只允许两种位置：
 *  1. **项目内受控 review 树**：`<project>/review` 本身或其子目录；
 *  2. **项目外目录**（隔离输出）。
 *
 * 拒绝：项目根、项目内其它任何子目录（如 `src/`、`scripts/`、`public/`）、
 * 以及「名义上在项目内但经符号链接实际逸出」或「名义在项目外但实际指回项目内」的路径。
 * 判定一律基于 **realpath**，因此现存符号链接不能绕过。
 */
export function assertReviewDirOutsideSource(
  projectDir: string,
  entryPoint: string,
  reviewDir: string,
): void {
  const projectReal = realpathOrSelf(projectDir);
  const reviewResolved = path.resolve(reviewDir);
  const reviewReal = realpathOfExistingOrNearest(reviewResolved);
  const controlledReal = realpathOfExistingOrNearest(path.join(projectDir, 'review'));

  const insideProject = (p: string) => isInside(projectReal, p);
  const insideControlled = (p: string) =>
    p === controlledReal || isInside(controlledReal, p);

  for (const candidate of new Set([reviewResolved, reviewReal])) {
    if (candidate === projectReal) {
      throw new Error(`--review-dir 不能是项目根目录：${reviewDir}`);
    }
    // 真实路径在项目内 → 必须落在受控 review 树内。
    if (insideProject(candidate) && !insideControlled(candidate)) {
      throw new Error(
        `--review-dir 只能指向项目内的 review/ 受控目录或项目外目录；` +
          `该路径解析后落在 ${candidate}，不在 ${controlledReal} 之内（源码与其它目录禁止写入）`,
      );
    }
  }

  // 名义在项目内、真实在项目外：视为逸出，拒绝。
  if (insideProject(reviewResolved) && !insideProject(reviewReal)) {
    throw new Error(
      `--review-dir 名义在项目内但经符号链接逸出到 ${reviewReal}；拒绝写入`,
    );
  }

  // 名义在项目外、真实落回项目源码区：同样拒绝。
  if (!insideProject(reviewResolved) && insideProject(reviewReal) && !insideControlled(reviewReal)) {
    throw new Error(
      `--review-dir 解析后落回项目源码区 ${reviewReal}；拒绝写入`,
    );
  }

  void entryPoint;
}

/**
 * 输出文件（feedback.json / feedback.md / 锁）不得经现存符号链接逃出 review 根。
 * 只检查**已存在**的路径（新建文件无法预先成为链接）。
 */
export function assertContainedOutputFiles(reviewDir: string, files: readonly string[]): void {
  const rootResolved = path.resolve(reviewDir);
  const rootReal = realpathOfExistingOrNearest(rootResolved);

  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(file);
    } catch {
      continue;
    }
    const real = realpathOrSelf(file);
    if (!(real === rootReal || isInside(rootReal, real))) {
      throw new Error(
        `输出文件经符号链接指向 review 目录之外：${file} → ${real}；拒绝启动`,
      );
    }
    // 普通文件但位于链接目录内的情况已由 realpath 覆盖。
    void stat;
  }
}

function isInside(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  return candidate.startsWith(root + path.sep);
}

function nearestExistingAncestor(p: string): string | null {
  let current = p;
  for (;;) {
    if (fs.existsSync(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** 路径存在则 realpath；不存在则取最近存在祖先的 realpath 再拼回剩余段。 */
function realpathOfExistingOrNearest(p: string): string {
  if (fs.existsSync(p)) return realpathOrSelf(p);
  const ancestor = nearestExistingAncestor(p);
  if (!ancestor) return path.resolve(p);
  const real = realpathOrSelf(ancestor);
  const tail = path.relative(ancestor, p);
  return tail ? path.join(real, tail) : real;
}

function realpathOrSelf(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}
