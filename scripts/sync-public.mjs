#!/usr/bin/env node
/**
 * Generate a clean, orphan `public` branch from a source ref.
 *
 * The local `dev` / `main` history keeps internal process documents. The
 * `public` branch is a single linear release line built with plumbing
 * commands only: it never contains internal commits, and the working tree,
 * index, and current branch of the caller are never touched.
 *
 * Usage:
 *   node scripts/sync-public.mjs [--from <ref>] [--message <msg>]
 *
 * Defaults: --from main, --message "Release v<package.json version>".
 *
 * The first run creates an orphan root commit. Later runs append one commit
 * on top of the existing `public` tip, so the published history reads as
 * `Release v0.4.0` -> `Release v0.5.0` -> ... with no internal commits.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const BRANCH = "public";

/** Paths that stay local and never reach the public branch. */
const EXCLUDED_PATHS = [
  "AGENTS.md",
  "scripts/sync-public.mjs",
  "examples/review-animation/review/.server.lock",
];

/** The only doc files that stay public; everything else under doc/ is internal. */
const PUBLIC_DOC_FILES = new Set(["README.md", "REQUIREMENTS.md", "architecture.md"]);

/** Markdown links to internal files that must disappear from public READMEs. */
const PRIVATE_LINK_RE =
  /\]\((?:\.\/)?(?:AGENTS\.md|doc\/work-log\.md|doc\/release-v\d+\.\d+\.\d+-(?:acceptance|tdd-evidence)\.md)(?:#[^)]*)?\)/;

/** Relative-link matcher for Markdown inline links and images. */
const LINK_RE = /(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

class SyncError extends Error {}

/** Throw instead of exiting, so the temp directory cleanup in main() still runs. */
function fail(message) {
  throw new SyncError(message);
}

function runGit(args, { cwd, env, allowFailure = false, encoding = "utf8" } = {}) {
  const result = spawnSync("git", args, {
    cwd,
    env: { ...process.env, ...env },
    encoding,
    maxBuffer: 1024 * 1024 * 512,
  });
  if (result.error) {
    fail(`git ${args.join(" ")} failed: ${result.error.message}`);
  }
  if (result.status !== 0 && !allowFailure) {
    const stderr = String(result.stderr ?? "").trim();
    fail(`git ${args.join(" ")} exited with ${result.status}${stderr ? `: ${stderr}` : ""}`);
  }
  return result;
}

function parseArgs(argv) {
  const options = { from: "main", message: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--from") {
      options.from = argv[++i] ?? fail("--from requires a ref");
    } else if (arg === "--message") {
      options.message = argv[++i] ?? fail("--message requires text");
    } else if (arg === "-h" || arg === "--help") {
      console.log("Usage: node scripts/sync-public.mjs [--from <ref>] [--message <msg>]");
      process.exit(0);
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function extractArchive(root, ref, destination) {
  const archive = runGit(["archive", "--format=tar", ref], { cwd: root, encoding: "buffer" });
  const untar = spawnSync("tar", ["-xf", "-", "-C", destination], {
    input: archive.stdout,
    maxBuffer: 1024 * 1024 * 512,
  });
  if (untar.status !== 0) {
    fail(`tar extraction failed: ${String(untar.stderr ?? "").trim()}`);
  }
}

function removeExcluded(workDir) {
  for (const relative of EXCLUDED_PATHS) {
    fs.rmSync(path.join(workDir, relative), { force: true, recursive: true });
  }
  const docDir = path.join(workDir, "doc");
  if (fs.existsSync(docDir)) {
    for (const entry of fs.readdirSync(docDir, { withFileTypes: true })) {
      if (entry.isFile() && !PUBLIC_DOC_FILES.has(entry.name)) {
        fs.rmSync(path.join(docDir, entry.name), { force: true });
      }
    }
  }
}

/** Drop whole lines that link to internal documents. */
function removePrivateLinkLines(text) {
  return text
    .split("\n")
    .filter((line) => !PRIVATE_LINK_RE.test(line))
    .join("\n");
}

/** Regenerate the doc index so it only lists documents that stay public. */
function writePublicDocIndex(file) {
  fs.writeFileSync(
    file,
    [
      "# 项目文档",
      "",
      "安装、启动和使用说明见[项目 README](../README.md)。了解当前实现时，先读需求规格和架构文档。",
      "",
      "| 文件 | 用途 |",
      "| --- | --- |",
      "| [REQUIREMENTS.md](REQUIREMENTS.md) | v1 需求规格，定义审阅功能、反馈数据格式和 HTTP 接口契约。 |",
      "| [architecture.md](architecture.md) | 当前实现说明，覆盖模块职责、预览构建、源码定位和反馈持久化。 |",
      "",
    ].join("\n"),
  );
}

/** Point the root README index row at the documents that remain public. */
function rewriteDocIndexRow(file, description) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  const next = text.replace(
    /^(\|\s*\[doc\/README\.md\]\(doc\/README\.md\)\s*\|\s*)(.*?)(\s*\|\s*)$/m,
    `$1${description}$3`,
  );
  if (next !== text) fs.writeFileSync(file, next);
}

/** Rewrite links that do not resolve, using the file's directory as base. */
function cleanFileLinks(file) {
  const source = fs.readFileSync(file, "utf8");
  const lines = source.split("\n");
  let inFence = false;
  let fenceMarker = "";
  const rewritten = lines.map((line) => {
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1][0];
      } else if (fence[1][0] === fenceMarker) {
        inFence = false;
      }
      return line;
    }
    if (inFence) return line;
    return line.replace(LINK_RE, (whole, bang, label, target) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) return whole;
      const clean = decodeURIComponent(target.split("#")[0].split("?")[0]);
      if (!clean) return whole;
      const resolved = path.resolve(path.dirname(file), clean);
      if (fs.existsSync(resolved)) return whole;
      return label;
    });
  });
  const next = rewritten.join("\n");
  if (next !== source) fs.writeFileSync(file, next);
}

function walkMarkdown(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walkMarkdown(full));
    else if (entry.isFile() && entry.name.endsWith(".md")) found.push(full);
  }
  return found;
}

function findDeadLinks(dir) {
  const dead = [];
  for (const file of walkMarkdown(dir)) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    let inFence = false;
    let fenceMarker = "";
    lines.forEach((line, index) => {
      const fence = line.match(/^\s*(`{3,}|~{3,})/);
      if (fence) {
        if (!inFence) {
          inFence = true;
          fenceMarker = fence[1][0];
        } else if (fence[1][0] === fenceMarker) {
          inFence = false;
        }
        return;
      }
      if (inFence) return;
      for (const match of line.matchAll(LINK_RE)) {
        const target = match[3];
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) continue;
        const clean = decodeURIComponent(target.split("#")[0].split("?")[0]);
        if (!clean) continue;
        if (!fs.existsSync(path.resolve(path.dirname(file), clean))) {
          dead.push(`${path.relative(dir, file)}:${index + 1} -> ${target}`);
        }
      }
    });
  }
  return dead;
}

function buildTree(root, workDir, indexFile) {
  const gitDir = runGit(["rev-parse", "--absolute-git-dir"], { cwd: root }).stdout.trim();
  const env = { GIT_DIR: gitDir, GIT_INDEX_FILE: indexFile, GIT_WORK_TREE: workDir };
  runGit(["read-tree", "--empty"], { cwd: workDir, env });
  runGit(["add", "-A", "--", "."], { cwd: workDir, env });
  return runGit(["write-tree"], { cwd: workDir, env }).stdout.trim();
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const root = runGit(["rev-parse", "--show-toplevel"], { cwd: process.cwd() }).stdout.trim();
  runGit(["rev-parse", "--verify", `${options.from}^{commit}`], { cwd: root });

  const tmpRoot = path.join(os.homedir(), "tmp");
  fs.mkdirSync(tmpRoot, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(tmpRoot, "vibe-public-"));
  const indexFile = path.join(tmpRoot, `vibe-public-index-${process.pid}-${Date.now()}`);

  try {
    extractArchive(root, options.from, workDir);
    removeExcluded(workDir);

    // Keep the version note, pointing at the public changelog instead of the
    // internal acceptance records it originally linked to.
    const zhReadme = path.join(workDir, "README.zh-CN.md");
    if (fs.existsSync(zhReadme)) {
      const text = fs.readFileSync(zhReadme, "utf8");
      const next = text.replace(
        /^- 当前版本为 `(v\d+\.\d+\.\d+)`.*$/m,
        "- 当前版本为 `$1`，变更见 [CHANGELOG.md](CHANGELOG.md)。",
      );
      if (next !== text) fs.writeFileSync(zhReadme, next);
    }

    // Public READMEs: drop lines that point at local-only documents.
    for (const name of ["README.md", "README.zh-CN.md"]) {
      const file = path.join(workDir, name);
      if (fs.existsSync(file)) {
        fs.writeFileSync(file, removePrivateLinkLines(fs.readFileSync(file, "utf8")));
      }
    }

    // doc/README.md: regenerate the index of public documents only.
    const docIndex = path.join(workDir, "doc", "README.md");
    writePublicDocIndex(docIndex);
    rewriteDocIndexRow(
      path.join(workDir, "README.md"),
      "Index of requirements and architecture.",
    );
    rewriteDocIndexRow(
      path.join(workDir, "README.zh-CN.md"),
      "需求规格与架构说明索引。",
    );

    // Any remaining relative link with a missing target becomes plain text.
    for (const file of walkMarkdown(workDir)) cleanFileLinks(file);

    const dead = findDeadLinks(workDir);
    if (dead.length > 0) {
      console.error("sync-public: dead relative links remain in the export:");
      for (const item of dead) console.error(`  ${item}`);
      process.exitCode = 1;
      return;
    }

    const version = JSON.parse(fs.readFileSync(path.join(workDir, "package.json"), "utf8")).version;
    const message = options.message ?? `Release v${version}`;
    const tree = buildTree(root, workDir, indexFile);

    const currentTree = runGit(["rev-parse", "--verify", `${BRANCH}^{tree}`], {
      cwd: root,
      allowFailure: true,
    });
    if (currentTree.status === 0 && currentTree.stdout.trim() === tree) {
      console.log(`sync-public: 无变更，跳过提交（${BRANCH} 已是 ${options.from} 的公开导出）。`);
      return;
    }

    const parentResult = runGit(["rev-parse", "--verify", `${BRANCH}^{commit}`], {
      cwd: root,
      allowFailure: true,
    });
    const parent = parentResult.status === 0 ? parentResult.stdout.trim() : null;

    const commitArgs = ["commit-tree", tree];
    if (parent) commitArgs.push("-p", parent);
    commitArgs.push("-m", message);
    const commit = runGit(commitArgs, { cwd: root }).stdout.trim();

    const updateArgs = ["update-ref", `refs/heads/${BRANCH}`, commit];
    if (parent) updateArgs.push(parent);
    runGit(updateArgs, { cwd: root });

    const fileCount = runGit(["ls-tree", "-r", "--name-only", BRANCH], { cwd: root })
      .stdout.trim()
      .split("\n")
      .filter(Boolean).length;
    const mdCount = walkMarkdown(workDir).length;

    console.log(`sync-public: ${parent ? "追加" : "创建 orphan"}提交 ${commit.slice(0, 12)}`);
    console.log(`  branch : ${BRANCH}${parent ? ` (parent ${parent.slice(0, 12)})` : " (root commit)"}`);
    console.log(`  message: ${message}`);
    console.log(`  files  : ${fileCount} (${mdCount} markdown, 0 dead relative links)`);
    console.log(`  source : ${options.from}`);
    console.log("  下一步 : git push origin public:main");
  } finally {
    fs.rmSync(workDir, { force: true, recursive: true });
    fs.rmSync(indexFile, { force: true });
  }
}

try {
  main();
} catch (error) {
  if (!(error instanceof SyncError)) throw error;
  console.error(`sync-public: ${error.message}`);
  process.exitCode = 1;
}
