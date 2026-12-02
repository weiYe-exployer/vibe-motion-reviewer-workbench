#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {resolveProject} from '../dist/server/project.js';
import {startServer} from '../dist/server/index.js';

const USAGE = `
用法：vibe-review <项目目录> [选项]

  --port <n>          指定端口。被占用时报错退出，不自动换端口
                      （不指定时先试 4400，被占用则回退系统空闲端口）
  --force             忽略 bundle 缓存，强制重新打包
  --no-open           不自动打开浏览器
  --review-dir <path> 指定 review 输出目录（默认 <项目>/review）
                      只允许项目内 review/ 受控树或项目外目录
  --force-reset       备份旧版 feedback.json 到 ~/tmp 后清空重建
  --entry <path>      显式指定 Remotion 入口
  --timeline <path>   已废弃：自 v0.4.0 起被忽略，工作台直接读取 Remotion 原生序列
  -h, --help          显示帮助
`.trim();

export function parseArgs(argv) {
  const positional = [];
  let port;
  let force = false;
  let open = true;
  let reviewDir;
  let forceReset = false;
  let entry;
  let timeline;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') return {help: true};
    if (a === '--force') { force = true; continue; }
    if (a === '--no-open') { open = false; continue; }
    if (a === '--force-reset') { forceReset = true; continue; }
    if (a === '--port') {
      port = parsePort(argv[++i], '--port');
      continue;
    }
    if (a.startsWith('--port=')) {
      port = parsePort(a.slice('--port='.length), '--port');
      continue;
    }
    if (a === '--review-dir') { reviewDir = requireValue(argv[++i], '--review-dir'); continue; }
    if (a.startsWith('--review-dir=')) { reviewDir = requireValue(a.slice('--review-dir='.length), '--review-dir'); continue; }
    if (a === '--entry') { entry = requireValue(argv[++i], '--entry'); continue; }
    if (a.startsWith('--entry=')) { entry = requireValue(a.slice('--entry='.length), '--entry'); continue; }
    if (a === '--timeline') { timeline = requireValue(argv[++i], '--timeline'); continue; }
    if (a.startsWith('--timeline=')) { timeline = requireValue(a.slice('--timeline='.length), '--timeline'); continue; }
    if (a.startsWith('-')) throw new Error(`未知选项：${a}`);
    positional.push(a);
  }

  if (positional.length === 0) throw new Error('缺少项目目录参数');
  if (positional.length > 1) throw new Error(`多余的参数：${positional.slice(1).join(' ')}`);
  return {help: false, projectDir: positional[0], port, force, open, reviewDir, forceReset, entry, timeline};
}

function parsePort(raw, flag) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`${flag} 需要一个 0–65535 的整数，收到：${raw ?? '(缺失)'}`);
  }
  return value;
}

function requireValue(raw, flag) {
  if (raw === undefined || raw === '' || raw.startsWith('-')) {
    throw new Error(`${flag} 需要一个值`);
  }
  return raw;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    console.error(USAGE);
    process.exit(1);
  }

  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (args.timeline !== undefined) {
    // R11-SEQ-05：`--timeline` 保留解析但不再读盘/校验，只提示一次并忽略。
    console.error('[vibe-review] 已废弃：--timeline 自 v0.4.0 起被忽略，工作台直接读取 Remotion 原生序列。');
  }

  let project;
  try {
    project = resolveProject(args.projectDir, {
      entry: args.entry,
      reviewDir: args.reviewDir,
    });
  } catch (e) {
    console.error(`启动失败：${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  const started = Date.now();
  let handle;
  try {
    handle = await startServer(project, {
      port: args.port,
      force: args.force,
      forceReset: args.forceReset,
      onLog: (m) => console.log(`  ${m}`),
    });
  } catch (e) {
    console.error(`\n启动失败：${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }

  console.log(`\n  审阅工作台已启动：${handle.url}`);
  console.log(`  项目：${project.name}（${project.dir}）`);
  console.log(`  review：${project.reviewDir}`);
  console.log(`  用时：${Date.now() - started}ms\n`);

  if (args.open) openBrowser(handle.url);

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    handle.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, args, {detached: true, stdio: 'ignore'}).unref();
  } catch {
    // 打不开就算了
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;

if (invokedDirectly) {
  main().catch((e) => {
    console.error(`\n启动失败：${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  });
}
