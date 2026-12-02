/** 「意见两态 / 完成回执 / 重开」集成测试公共设施。
 *
 * 端点契约来自协调裁决（[feedback-resolution-and-anchors.md §协调裁决]）：
 * - `POST /api/feedback/:id/complete`：同一 ID；`expectedRevision` 必填（非负安全整数）；
 *   `summary` 非空；`verification` 可选；不以交接或定位可用为前提。
 * - `POST /api/feedback/:id/reopen`：只做 `fixed → open`；要求 `expectedRevision`；
 *   保留既有回执与历史；终态仍冻结。
 *
 * 读取一律宽容：回执字段名以实现回执为准，这里只认「有摘要 / 有时间 / 有起始版本」。
 */

import fs from 'node:fs';
import path from 'node:path';
import {api, type RawResult, type TestServer} from './helpers.ts';

export function complete(
  server: TestServer,
  id: string,
  body: Record<string, unknown>,
): Promise<RawResult> {
  return api(server, 'POST', `/api/feedback/${encodeURIComponent(id)}/complete`, body);
}

export function reopen(
  server: TestServer,
  id: string,
  body: Record<string, unknown> = {},
): Promise<RawResult> {
  return api(server, 'POST', `/api/feedback/${encodeURIComponent(id)}/reopen`, body);
}

export function feedbackJsonPath(reviewDir: string): string {
  return path.join(reviewDir, 'feedback.json');
}

export function ledgerBytes(reviewDir: string): string {
  return fs.readFileSync(feedbackJsonPath(reviewDir), 'utf8');
}

export function readLedger(reviewDir: string): any[] {
  const file = feedbackJsonPath(reviewDir);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function findNote(reviewDir: string, id: string): any {
  const note = readLedger(reviewDir).find((n) => n.id === id);
  if (!note) throw new Error(`意见不存在：${id}`);
  return note;
}

export function mdText(reviewDir: string): string {
  const file = path.join(reviewDir, 'feedback.md');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

export function leftoverTemps(reviewDir: string): string[] {
  return fs.readdirSync(reviewDir).filter((n) => n.startsWith('.feedback.') && n.endsWith('.tmp'));
}

/**
 * 宽容读取完成回执：接受 `agentReceipt` / `receipt` / `completion` 等命名，
 * 只归一化成「摘要 + 时间 + 起始版本」三个语义。
 */
export type ReceiptView = {
  present: boolean;
  summary: string | null;
  at: string | null;
  fromRevision: number | null;
  raw: unknown;
};

export function readReceipt(note: any): ReceiptView {
  const raw =
    note?.agentReceipt ??
    note?.receipt ??
    note?.completion ??
    note?.completionReceipt ??
    null;
  if (!raw || typeof raw !== 'object') {
    return {present: false, summary: null, at: null, fromRevision: null, raw: null};
  }
  const dict = raw as Record<string, unknown>;
  const summary =
    typeof dict.summary === 'string'
      ? dict.summary
      : typeof dict.text === 'string'
        ? dict.text
        : null;
  const at = typeof dict.at === 'string' ? dict.at : typeof dict.completedAt === 'string' ? dict.completedAt : null;
  const fromRevision =
    typeof dict.fromRevision === 'number'
      ? dict.fromRevision
      : typeof dict.startedRevision === 'number'
        ? dict.startedRevision
        : null;
  return {present: true, summary, at, fromRevision, raw};
}

/** 把一条完整 Note 以 JSON 写进 review 目录（用于播种旧数据 / 固定前置）。 */
export function seedNotes(reviewDir: string, notes: unknown[]): string {
  fs.mkdirSync(reviewDir, {recursive: true});
  const file = feedbackJsonPath(reviewDir);
  fs.writeFileSync(file, `${JSON.stringify(notes, null, 2)}\n`);
  return fs.readFileSync(file, 'utf8');
}

/** 一条与 v1 同构的旧意见（无任何台账字段）。 */
export function legacyNote(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'legacy-1',
    status: 'open',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    compositionId: 'Mini-16x9',
    frameAnchor: {
      absoluteFrame: 10,
      shotId: 'Mini-16x9',
      shotRelativeFrame: 10,
      actId: null,
      actRelativeFrame: null,
    },
    fingerprint: null,
    category: 'other',
    text: '旧意见',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
    ...overrides,
  };
}

/** 一个形状合法的 JSX 锚点（内容故意与任何真实构建都对不上）。 */
export function fakeJsxAnchor(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    definitionId: 'src/index.tsx:1:1',
    file: 'src/index.tsx',
    tagName: 'circle',
    start: {line: 1, column: 1},
    end: {line: 1, column: 2},
    sourceSha256: '0'.repeat(64),
    instance: null,
    instanceRisk: 'none',
    precision: 'element',
    ...overrides,
  };
}

/** 一个形状合法的元素指纹。 */
export function fingerprintWith(jsxAnchor: Record<string, unknown> | null): Record<string, unknown> {
  return {
    tagName: 'circle',
    text: null,
    attributes: {},
    cssPath: 'svg:nth-child(1) > circle:nth-child(1)',
    bbox: {x: 10, y: 10, width: 20, height: 20},
    sourceLocation: null,
    dataReviewId: 'anchors-stable',
    jsxAnchor,
  };
}
