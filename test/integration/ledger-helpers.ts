/** 台账（R6-LEDGER）集成测试公共设施。
 *
 * 只做三件事，避免各用例各写一套：
 * - 台账端点调用（交接 / 替代 / 撤回 / 视图）；
 * - 落盘读取（JSON 字节、MD 文本、目录清单）；
 * - 构造合法 Note 与状态流转（open → fixed → verified | rejected）。
 *
 * 契约来源：[实现设计](../../doc/feedback-ledger-design.md) §6/§9/§10/§12/§14。
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  api,
  json,
  makeInput,
  MINI,
  type RawResult,
  type TestServer,
} from './helpers.ts';

export function feedbackJsonPath(reviewDir: string): string {
  return path.join(reviewDir, 'feedback.json');
}

export function feedbackMdPath(reviewDir: string): string {
  return path.join(reviewDir, 'feedback.md');
}

export function readLedger(reviewDir: string): any[] {
  const file = feedbackJsonPath(reviewDir);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** feedback.json 的**原始字节**（用于「失败时字节不变」类断言）。 */
export function ledgerBytes(reviewDir: string): string {
  return fs.readFileSync(feedbackJsonPath(reviewDir), 'utf8');
}

export function mdText(reviewDir: string): string {
  const file = feedbackMdPath(reviewDir);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/** 目录内本命名空间的残留临时文件（写失败后必须为空）。 */
export function leftoverTemps(reviewDir: string): string[] {
  return fs.readdirSync(reviewDir).filter((n) => n.startsWith('.feedback.') && n.endsWith('.tmp'));
}

export function errorCode(result: RawResult): string | null {
  try {
    const body = JSON.parse(result.body) as {code?: unknown; issues?: Array<{message?: string}>};
    if (typeof body.code === 'string') return body.code;
    // 字段校验类错误把 code 放在 issues[].message（v1 既有形态）。
    const issue = body.issues?.find((i) => typeof i.message === 'string');
    return issue?.message ?? null;
  } catch {
    return null;
  }
}

/** 是否命中某个错误码：接受顶层 `code` 或 issues 里的同名字符串。 */
export function mentionsCode(result: RawResult, code: string): boolean {
  return result.body.includes(code);
}

/** 一个合法的元素指纹（用于「已交接后锚点锁」与「未交接可改指纹」）。 */
export function elementFingerprint(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tagName: 'h1',
    text: 'MINI FIXTURE',
    attributes: {},
    cssPath: 'div:nth-child(1) > h1:nth-child(1)',
    bbox: {x: 10, y: 20, width: 100, height: 40},
    sourceLocation: {file: 'src/index.tsx', line: 20, column: 7},
    dataReviewId: null,
    ...overrides,
  };
}

export async function createNote(
  server: TestServer,
  overrides: Record<string, unknown> = {},
): Promise<any> {
  const res = await api(server, 'POST', '/api/feedback', makeInput(overrides));
  if (res.status !== 200) {
    throw new Error(`新建意见失败：${res.status} ${res.body}`);
  }
  return json(res);
}

/** 以已落盘记录为底，构造一次「普通编辑/状态流转」请求体。 */
export function bodyOf(note: any, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: note.id,
    compositionId: note.compositionId,
    frameAnchor: note.frameAnchor,
    fingerprint: note.fingerprint,
    category: note.category,
    text: note.text,
    severity: note.severity,
    agentReply: note.agentReply,
    ...overrides,
  };
}

export function updateNote(
  server: TestServer,
  note: any,
  overrides: Record<string, unknown> = {},
): Promise<RawResult> {
  return api(server, 'POST', '/api/feedback', bodyOf(note, overrides));
}

/** 走完整状态机：新建 → fixed → verified。返回落盘后的记录。 */
export async function makeVerified(server: TestServer, overrides: Record<string, unknown> = {}): Promise<any> {
  const created = await createNote(server, overrides);
  const fixed = await updateNote(server, created, {status: 'fixed'});
  if (fixed.status !== 200) throw new Error(`open→fixed 失败：${fixed.status} ${fixed.body}`);
  const verified = await updateNote(server, json(fixed), {status: 'verified'});
  if (verified.status !== 200) throw new Error(`fixed→verified 失败：${verified.status} ${verified.body}`);
  return json(verified);
}

export async function makeFixed(server: TestServer, overrides: Record<string, unknown> = {}): Promise<any> {
  const created = await createNote(server, overrides);
  const fixed = await updateNote(server, created, {status: 'fixed'});
  if (fixed.status !== 200) throw new Error(`open→fixed 失败：${fixed.status} ${fixed.body}`);
  return json(fixed);
}

export async function makeRejected(server: TestServer, overrides: Record<string, unknown> = {}): Promise<any> {
  const fixed = await makeFixed(server, overrides);
  const rejected = await updateNote(server, fixed, {status: 'rejected'});
  if (rejected.status !== 200) throw new Error(`fixed→rejected 失败：${rejected.status} ${rejected.body}`);
  return json(rejected);
}

// ---------------------------------------------------------------- 台账端点

export function handoff(
  server: TestServer,
  id: string,
  body: Record<string, unknown> = {channel: 'manual'},
): Promise<RawResult> {
  return api(server, 'POST', `/api/feedback/${encodeURIComponent(id)}/handoff`, body);
}

export function supersede(
  server: TestServer,
  id: string,
  by: string,
  extra: Record<string, unknown> = {},
): Promise<RawResult> {
  return api(server, 'POST', `/api/feedback/${encodeURIComponent(id)}/supersede`, {by, ...extra});
}

export function withdraw(
  server: TestServer,
  id: string,
  body: Record<string, unknown> = {},
): Promise<RawResult> {
  return api(server, 'POST', `/api/feedback/${encodeURIComponent(id)}/withdraw`, body);
}

export function listView(server: TestServer, view?: string): Promise<RawResult> {
  const p = view === undefined ? '/api/feedback' : `/api/feedback?view=${encodeURIComponent(view)}`;
  return api(server, 'GET', p);
}

/** 从视图响应里取 id 集合（排序后便于比较）。 */
export function idsOf(result: RawResult): string[] {
  const body = json(result) as {notes?: Array<{id: string}>};
  return (body.notes ?? []).map((n) => n.id).sort();
}

/** 按落盘状态推导各视图应有的 id 集合（独立于服务端筛选实现）。 */
export function expectedViews(reviewDir: string): {all: string[]; todo: string[]; review: string[]; history: string[]} {
  const notes = readLedger(reviewDir);
  const ids = (pred: (n: any) => boolean) => notes.filter(pred).map((n) => n.id).sort();
  return {
    all: ids(() => true),
    todo: ids((n) => n.status === 'open'),
    review: ids((n) => n.status === 'fixed'),
    history: ids((n) => ['verified', 'rejected', 'withdrawn', 'superseded'].includes(n.status)),
  };
}

/** mini 夹具的合成元数据（帧号上限 90）。 */
export const LEDGER_COMP = MINI;
