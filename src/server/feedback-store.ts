/** 意见存储：JSON 为唯一真值，MD 为幂等投影（补充 2 §6.2 / §6.4 / Q3）。
 *
 * 提交顺序（不可颠倒）：
 *   1. canonicalJson = JSON.stringify(notes, null, 2) + '\n'
 *   2. 写 <review>/.feedback.json.<pid>.<nonce>.tmp → fsync
 *   3. rename → feedback.json            ← 原子提交点
 *   4. 渲染 md（首行 src=<sha256(canonicalJson)>）
 *   5. 写 <review>/.feedback.md.<pid>.<nonce>.tmp → fsync → rename
 *
 * 崩溃在 3 之后 5 之前：JSON 新、MD 旧 → 由 `healMarkdown` 在下一次 GET/启动时收敛。
 * 临时文件一律建在目标同目录，避免跨文件系统 rename（EXDEV）。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {Note} from '../shared/types.ts';
import type {Timeline} from '../shared/frame-anchor.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import {resolveAnchor} from '../shared/jsx-manifest.ts';
import {renderFeedbackMd} from '../shared/feedback-md.ts';
import {validateNote} from '../shared/validate.ts';
import {acquireLock, type HeldLock} from './lock.ts';

export type FeedbackPaths = {
  reviewDir: string;
  feedbackJson: string;
  feedbackMd: string;
  writeLock: string;
};

/** 旧版/不兼容数据：默认报错，原文件不动（Q3）。 */
export class LegacyFeedbackError extends Error {
  readonly file: string;
  readonly issues: string[];
  constructor(file: string, issues: string[]) {
    super(
      `feedback.json 不是本产品的数据格式（${file}）：${issues.slice(0, 3).join('；')}${
        issues.length > 3 ? ` 等 ${issues.length} 项` : ''
      }。原文件未被修改。请加 --force-reset 备份后重建。`,
    );
    this.name = 'LegacyFeedbackError';
    this.file = file;
    this.issues = issues;
  }
}

export type ResetBackup = {backupDir: string; backupFile: string};

/**
 * `--force-reset`：把原文件复制到 `~/tmp/vibe-review-reset-<ts>-<rand>/`。
 * 备份失败则抛错（调用方保留原件并退出）。
 */
export function backupForReset(file: string): ResetBackup {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = crypto.randomBytes(4).toString('hex');
  const backupDir = path.join(
    process.env.HOME ?? '/tmp',
    'tmp',
    `vibe-review-reset-${stamp}-${rand}`,
  );
  fs.mkdirSync(backupDir, {recursive: true});
  const backupFile = path.join(backupDir, path.basename(file));
  fs.copyFileSync(file, backupFile);
  // 复制后再校验字节一致，避免「以为备份了其实没有」。
  const original = fs.readFileSync(file);
  const copied = fs.readFileSync(backupFile);
  if (!original.equals(copied)) {
    throw new Error(`备份校验失败（字节不一致）：${backupFile}；原文件未改动`);
  }
  return {backupDir, backupFile};
}

export type ReadResult =
  | {kind: 'empty'; notes: Note[]}
  | {kind: 'ok'; notes: Note[]}
  | {kind: 'legacy'; issues: string[]};

/** 读取并逐条校验；不写任何文件。 */
export function readNotes(file: string): ReadResult {
  if (!fs.existsSync(file)) return {kind: 'empty', notes: []};

  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`无法读取 feedback.json：${file}（${(err as Error).message}）`);
  }
  if (raw.trim() === '') return {kind: 'empty', notes: []};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {kind: 'legacy', issues: [`JSON 解析失败：${(err as Error).message}`]};
  }
  if (!Array.isArray(parsed)) {
    return {kind: 'legacy', issues: ['顶层必须是数组']};
  }

  const notes: Note[] = [];
  const issues: string[] = [];
  parsed.forEach((item, index) => {
    const result = validateNote(item);
    if (result.ok) notes.push(result.value);
    else {
      for (const issue of result.issues) {
        issues.push(`[${index}].${issue.path}：${issue.message}`);
      }
    }
  });

  if (issues.length > 0) return {kind: 'legacy', issues};
  return {kind: 'ok', notes};
}

export function canonicalJson(notes: readonly Note[]): string {
  return `${JSON.stringify(notes, null, 2)}\n`;
}

export function hashOf(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function renderMarkdown(
  notes: readonly Note[],
  timelines: Record<string, Timeline | null> | undefined,
  srcHash: string,
  jsxManifest?: JsxManifest | null,
): string {
  return renderFeedbackMd(notes, {
    timelines,
    srcHash,
    resolveJsxAnchor: jsxManifest
      ? (anchor) => resolveAnchor({anchor, manifest: jsxManifest})
      : undefined,
  });
}

function tmpPathFor(target: string, label: string): string {
  const dir = path.dirname(target);
  const base = path.basename(target);
  return path.join(
    dir,
    `.${base}.${label}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );
}

/** 同目录写 tmp → fsync → rename。 */
function writeAtomic(target: string, data: string, label: string): void {
  const tmp = tmpPathFor(target, label);
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // 忽略清理失败
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') {
      throw new Error(
        `rename 跨文件系统失败（${target}）；未降级为直接覆盖，原文件保持不变`,
      );
    }
    throw err;
  }
}

/** 清理本命名空间的残留 tmp（超过 1 分钟未修改）。 */
export function sweepStaleTemps(reviewDir: string): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(reviewDir);
  } catch {
    return;
  }
  const cutoff = Date.now() - 60_000;
  for (const name of entries) {
    if (!name.startsWith('.feedback.')) continue;
    if (!name.endsWith('.tmp')) continue;
    const full = path.join(reviewDir, name);
    try {
      if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
    } catch {
      // 忽略
    }
  }
}

export type StoreOptions = {
  /** 时间轴桶（供 MD 分组与 fps）；可动态更新。 */
  getTimelines: () => Record<string, Timeline | null>;
  /**
   * 可信 JSX manifest（供 MD 投影做读时定位判定）。缺失时 MD 只输出原位置，
   * 不把任何位置呈现为「当前定位」。
   */
  getJsxManifest?: () => JsxManifest | null;
  /** 锁等待上限。 */
  lockTimeoutMs?: number;
};

export type MutateResult = {notes: Note[]; healed: boolean};

/**
 * 读-改-写：持有每写锁，原子提交 JSON，再投影 MD。
 * MD 失败不回滚 JSON（JSON 已是真值），记录在 `healed=false` 上由调用方决定是否告警。
 */
export async function mutateNotes(
  paths: FeedbackPaths,
  options: StoreOptions,
  mutate: (notes: Note[]) => Note[],
): Promise<MutateResult> {
  fs.mkdirSync(paths.reviewDir, {recursive: true});
  const lock: HeldLock = await acquireLock(paths.writeLock, {
    purpose: 'feedback-write',
    timeoutMs: options.lockTimeoutMs,
  });
  try {
    sweepStaleTemps(paths.reviewDir);
    const current = readNotes(paths.feedbackJson);
    if (current.kind === 'legacy') {
      throw new LegacyFeedbackError(paths.feedbackJson, current.issues);
    }
    const next = mutate([...current.notes]);
    const json = canonicalJson(next);
    writeAtomic(paths.feedbackJson, json, 'json');

    let healed = true;
    try {
      const md = renderMarkdown(next, options.getTimelines(), hashOf(json), options.getJsxManifest?.() ?? null);
      writeAtomic(paths.feedbackMd, md, 'md');
    } catch {
      healed = false;
    }
    return {notes: next, healed};
  } finally {
    lock.release();
  }
}

/**
 * MD 自愈：以**实际完整投影**为准，而不是只看首行 hash。
 *
 * - 首行 `src=<sha256(JSON)>` 仍保留（供人读与测试确认 JSON 来源），
 *   但它发现不了「时间轴变化导致分组/时间码变化」或「正文被改」，
 *   所以这里重新渲染整份 MD 并与磁盘逐字节比较。
 * - 与写事务**共用同一把每写锁**，避免自愈与 POST 交叉写坏文件。
 * - 失败只返回 false，不影响读接口。
 */
export async function healMarkdown(
  paths: FeedbackPaths,
  options: StoreOptions,
): Promise<boolean> {
  let lock: HeldLock | null = null;
  try {
    lock = await acquireLock(paths.writeLock, {
      purpose: 'feedback-md-heal',
      timeoutMs: options.lockTimeoutMs,
    });
    const current = readNotes(paths.feedbackJson);
    if (current.kind === 'legacy') return false;

    const json = canonicalJson(current.notes);
    const expected = renderMarkdown(current.notes, options.getTimelines(), hashOf(json), options.getJsxManifest?.() ?? null);

    const existing = fs.existsSync(paths.feedbackMd)
      ? fs.readFileSync(paths.feedbackMd, 'utf8')
      : null;
    if (existing === expected) return true;

    writeAtomic(paths.feedbackMd, expected, 'md');
    return true;
  } catch {
    return false;
  } finally {
    lock?.release();
  }
}

/** 启动时：确保目录存在，并对现有数据做一次自愈尝试。 */
export async function prepareStore(
  paths: FeedbackPaths,
  options: StoreOptions,
): Promise<{notes: Note[]; legacy: boolean; healed: boolean}> {
  fs.mkdirSync(paths.reviewDir, {recursive: true});
  sweepStaleTemps(paths.reviewDir);
  const result = readNotes(paths.feedbackJson);
  if (result.kind === 'legacy') return {notes: [], legacy: true, healed: false};
  const healed = await healMarkdown(paths, options);
  return {notes: result.notes, legacy: false, healed};
}
