/** 台账写操作：交接、替代、撤回、删除门禁（R6-LEDGER-04/05，§6/§9/§10）。
 *
 * 全部是**纯计算**：接收当前 notes 与上下文，返回新数组或可诊断错误。
 * 原子提交由调用方（`mutateNotes`）完成，因此「替代两条记录一次提交」天然成立。
 */

import type {AgentReceipt, HandoffChannel, Note} from '../shared/types.ts';
import {
  canCompleteNote,
  canDeleteNote,
  canReopenNote,
  canWithdrawNote,
  isReferenced,
  wasHandedOff,
} from '../shared/ledger.ts';

export type LedgerFailure = {
  ok: false;
  status: number;
  message: string;
  code: string;
  reason?: string;
};

export type LedgerOk = {ok: true; notes: Note[]; note: Note};

export type LedgerResult = LedgerOk | LedgerFailure;

function failure(status: number, code: string, message: string): LedgerFailure {
  return {ok: false, status, message, code, reason: message};
}

function revisionOf(note: Note): number {
  return typeof note.revision === 'number' ? note.revision : 0;
}

function replaceAt(notes: readonly Note[], index: number, note: Note): Note[] {
  const next = [...notes];
  next[index] = note;
  return next;
}

function checkRevision(note: Note, expected: number | undefined): LedgerFailure | null {
  if (expected === undefined) return null;
  if (expected !== revisionOf(note)) {
    return failure(
      409,
      'REVISION_CONFLICT',
      `意见已被修改（期望第 ${expected} 版，实际第 ${revisionOf(note)} 版）；请刷新后重试`,
    );
  }
  return null;
}

/**
 * 单条交接（§6）：只允许 `open`；写入/刷新 `handoff`，追加 `handoff` 事件。
 * `firstAt` 单调不变，重复交接只更新 `lastAt` 与 `revision`。
 */
export function handoffNote(
  notes: readonly Note[],
  id: string,
  options: {channel: HandoffChannel; now: string; expectedRevision?: number},
): LedgerResult {
  const index = notes.findIndex((n) => n.id === id);
  if (index === -1) return failure(404, 'NOT_FOUND', `意见不存在：${id}`);
  const note = notes[index];
  const conflict = checkRevision(note, options.expectedRevision);
  if (conflict) return conflict;
  if (note.status !== 'open') {
    return failure(409, 'NOT_OPEN', `只有待修复的意见可以交接；${id} 当前为 ${note.status}`);
  }
  const revision = revisionOf(note) + 1;
  const handoff = {
    firstAt: note.handoff?.firstAt ?? options.now,
    lastAt: options.now,
    revision,
    channel: options.channel,
  };
  const updated: Note = {
    ...note,
    handoff,
    updatedAt: options.now,
    revision,
    history: [...(note.history ?? []), {at: options.now, kind: 'handoff', by: 'reviewer'}],
  };
  return {ok: true, notes: replaceAt(notes, index, updated), note: updated};
}

/**
 * 显式替代（§9）：A（旧）→ B（新）。
 *
 * 前置：A 必须 `open`；B 必须存在、`open`、同合成；B 不能已有不同前任；
 * A 不能被替代过；禁止覆盖关系或成环。两条记录在一次返回中同时更新，
 * 由调用方一次 rename 提交，失败则原文件字节不变。
 */
export function supersedeNote(
  notes: readonly Note[],
  oldId: string,
  options: {by: string; now: string; expectedRevision?: number},
): LedgerResult {
  const oldIndex = notes.findIndex((n) => n.id === oldId);
  if (oldIndex === -1) return failure(404, 'NOT_FOUND', `意见不存在：${oldId}`);
  const oldNote = notes[oldIndex];
  const conflict = checkRevision(oldNote, options.expectedRevision);
  if (conflict) return conflict;

  if (oldNote.status === 'superseded' || oldNote.supersededBy != null) {
    return failure(409, 'ALREADY_SUPERSEDED', `意见 ${oldId} 已被替代，不能再被替代`);
  }
  if (oldNote.status !== 'open') {
    return failure(409, 'NOT_OPEN', `只有待修复的意见可以被替代；${oldId} 当前为 ${oldNote.status}`);
  }
  if (options.by === oldId) {
    return failure(400, 'INVALID_REFERENCE', '接替意见不能是自身');
  }
  const newIndex = notes.findIndex((n) => n.id === options.by);
  if (newIndex === -1) {
    return failure(400, 'INVALID_REFERENCE', `接替意见不存在：${options.by}`);
  }
  const newNote = notes[newIndex];
  if (newNote.status !== 'open') {
    return failure(409, 'NOT_OPEN', `接替意见必须仍待修复；${options.by} 当前为 ${newNote.status}`);
  }
  if (newNote.compositionId !== oldNote.compositionId) {
    return failure(409, 'INVALID_REFERENCE', '接替意见必须与原意见属于同一合成');
  }
  if (newNote.supersedes != null && newNote.supersedes !== oldId) {
    return failure(
      409,
      'PREDECESSOR_CONFLICT',
      `接替意见 ${options.by} 已替代了另一条意见（${newNote.supersedes}），不能再次成为接替方`,
    );
  }
  // 禁止成环：从 B 沿 supersededBy 链向上追溯，若回到 A 则成环。
  if (wouldCycle(notes, oldId, options.by)) {
    return failure(409, 'INVALID_REFERENCE', '替代关系会形成环');
  }

  const oldRevision = revisionOf(oldNote) + 1;
  const newRevision = revisionOf(newNote) + 1;

  const updatedOld: Note = {
    ...oldNote,
    status: 'superseded',
    supersededBy: options.by,
    updatedAt: options.now,
    revision: oldRevision,
    verifiedAt: null,
    history: [
      ...(oldNote.history ?? []),
      {at: options.now, kind: 'superseded', by: 'reviewer', to: options.by},
    ],
  };
  const updatedNew: Note = {
    ...newNote,
    supersedes: oldId,
    updatedAt: options.now,
    revision: newRevision,
    history: [
      ...(newNote.history ?? []),
      {at: options.now, kind: 'superseded', by: 'reviewer', to: oldId},
    ],
  };

  const next = [...notes];
  next[oldIndex] = updatedOld;
  next[newIndex] = updatedNew;
  return {ok: true, notes: next, note: updatedOld};
}

/**
 * 成环检测：接替方 B 是否已（直接或间接）被 A 接替。
 * 由于一条记录只能有一个 `supersededBy`，只需沿链向上走。
 */
function wouldCycle(notes: readonly Note[], oldId: string, by: string): boolean {
  const byId = new Map(notes.map((n) => [n.id, n]));
  let cursor: string | null = by;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === oldId) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const node = byId.get(cursor);
    cursor = node?.supersedes ?? null;
  }
  return false;
}

/**
 * 撤回（§10）：曾交接且 `open`/`fixed` → `withdrawn`（终态），保留记录。
 * 新版本、未交接的意见应改用删除。
 */
export function withdrawNote(
  notes: readonly Note[],
  id: string,
  options: {now: string; expectedRevision?: number},
): LedgerResult {
  const index = notes.findIndex((n) => n.id === id);
  if (index === -1) return failure(404, 'NOT_FOUND', `意见不存在：${id}`);
  const note = notes[index];
  const conflict = checkRevision(note, options.expectedRevision);
  if (conflict) return conflict;
  const verdict = canWithdrawNote(note);
  if (!verdict.ok) {
    return failure(409, verdict.code, verdict.reason);
  }
  const updated: Note = {
    ...note,
    status: 'withdrawn',
    withdrawnAt: options.now,
    updatedAt: options.now,
    revision: revisionOf(note) + 1,
    verifiedAt: null,
    history: [
      ...(note.history ?? []),
      {at: options.now, kind: 'withdrawn', by: 'reviewer', from: note.status, to: 'withdrawn'},
    ],
  };
  return {ok: true, notes: replaceAt(notes, index, updated), note: updated};
}

export type DeleteResult =
  | {ok: true; notes: Note[]; removed: Note}
  | {ok: false; status: 404; message: string; code?: undefined}
  | LedgerFailure;

/**
 * 删除门禁（§3.1 / 本批审定）：只允许新版本创建、可确认未交接、未被引用的 `open` 意见。
 */
export function deleteNote(
  notes: readonly Note[],
  id: string,
  options: {expectedRevision?: number} = {},
): DeleteResult {
  const index = notes.findIndex((n) => n.id === id);
  if (index === -1) return {ok: false, status: 404, message: `意见不存在：${id}`};
  const note = notes[index];
  const conflict = checkRevision(note, options.expectedRevision);
  if (conflict) return conflict;
  const verdict = canDeleteNote(note, notes);
  if (!verdict.ok) return failure(409, verdict.code, verdict.reason);
  const next = notes.filter((n) => n.id !== id);
  return {ok: true, notes: next, removed: note};
}

/** 供测试/诊断：某条意见是否仍出现在任何引用链里。 */
export function isReferencedByOthers(note: Note, notes: readonly Note[]): boolean {
  return isReferenced(note, notes);
}

/** 供测试/诊断：交接状态判定。 */
export function handedOff(note: Note): boolean {
  return wasHandedOff(note);
}

// ---------------------------------------------------------------- 两态：完成回执 / 手动重开

export type CompleteOptions = {
  /** Agent 声称开始处理时的版本；必填，由 HTTP 层校验值域。 */
  expectedRevision: number;
  summary: string;
  verification: string | null;
  now: string;
};

/**
 * Agent 完成回执（决策 1，实现设计 §4.2）。
 *
 * 判定顺序固定，任一失败都不产生任何写入：
 * 1. 不存在 → 404；
 * 2. `expectedRevision` 与当前不一致 → 409 `REVISION_CONFLICT`
 *    （重复 / 并发完成时后到者即在此失败）；
 * 3. 状态不是 `open` → 409 `NOT_OPEN`；
 * 4. 通过：置 `fixed`、写 `agentReceipt`、追加 `status`（agent）事件。
 *
 * 完成**不以交接或定位可用为前提**；不清除 `handoff`、不改锚点。
 */
export function completeNote(
  notes: readonly Note[],
  id: string,
  options: CompleteOptions,
): LedgerResult {
  const index = notes.findIndex((n) => n.id === id);
  if (index === -1) return failure(404, 'NOT_FOUND', `意见不存在：${id}`);
  const note = notes[index];

  if (options.expectedRevision !== revisionOf(note)) {
    return failure(
      409,
      'REVISION_CONFLICT',
      `意见已被修改（实际第 ${revisionOf(note)} 版，期望第 ${options.expectedRevision} 版）；请重新读取意见后再提交`,
    );
  }

  const verdict = canCompleteNote(note);
  if (!verdict.ok) return failure(409, verdict.code, verdict.reason);

  const revision = revisionOf(note) + 1;
  const receipt: AgentReceipt = {
    at: options.now,
    revision,
    fromRevision: options.expectedRevision,
    summary: options.summary,
    verification: options.verification,
  };
  const history = [...(note.history ?? [])];
  // 旧回复被回执覆盖前先留痕（R5）。
  if (note.agentReply != null && note.agentReply !== options.summary) {
    history.push({
      at: options.now,
      kind: 'edited',
      by: 'agent',
      field: 'agentReply',
      before: note.agentReply,
      after: options.summary,
    });
  }
  history.push({
    at: options.now,
    kind: 'status',
    by: 'agent',
    from: note.status,
    to: 'fixed',
    note: options.summary,
  });

  const updated: Note = {
    ...note,
    status: 'fixed',
    updatedAt: options.now,
    revision,
    verifiedAt: null,
    agentReply: options.summary,
    agentReceipt: receipt,
    history,
  };
  return {ok: true, notes: replaceAt(notes, index, updated), note: updated};
}

export type ReopenOptions = {
  /** 原始值；值域错误由本函数按固定顺序判为 400（终态优先于值域）。 */
  expectedRevision: unknown;
  reason: string | null;
  now: string;
};

/**
 * 审阅者手动重开（决策 1，实现设计 §4.3）：只做 `fixed → open`。
 *
 * 判定顺序（固定）：
 * 1. 不存在 → 404；
 * 2. 旧终态（verified / rejected / withdrawn / superseded）→ 409 `FROZEN`
 *    （终态语义优先于参数值域：无论如何都不可重开）；
 * 3. `expectedRevision` 缺失 / 非非负安全整数 → 400 `INVALID_INPUT`；
 * 4. 状态不是 `fixed` → 409 `NOT_FIXED`；
 * 5. 版本不一致 → 409 `REVISION_CONFLICT`。
 *
 * 保留 `handoff`、`agentReply`、`agentReceipt` 与所有锚点/关联字段。
 */
export function reopenNote(
  notes: readonly Note[],
  id: string,
  options: ReopenOptions,
): LedgerResult {
  const index = notes.findIndex((n) => n.id === id);
  if (index === -1) return failure(404, 'NOT_FOUND', `意见不存在：${id}`);
  const note = notes[index];

  if (note.status === 'verified' || note.status === 'rejected' || note.status === 'withdrawn' || note.status === 'superseded') {
    return failure(409, 'FROZEN', `该意见处于历史终态 ${note.status}，不能重新打开`);
  }

  const expected = options.expectedRevision;
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) {
    return failure(400, 'INVALID_INPUT', 'expectedRevision 必须是非负安全整数');
  }

  if (note.status !== 'fixed') {
    return failure(409, 'NOT_FIXED', `只有已修改的意见可以重新打开；该意见当前为 ${note.status}`);
  }

  if (expected !== revisionOf(note)) {
    return failure(
      409,
      'REVISION_CONFLICT',
      `意见已被修改（实际第 ${revisionOf(note)} 版，期望第 ${expected} 版）；请重新读取意见后再提交`,
    );
  }

  const revision = revisionOf(note) + 1;
  const event: NonNullable<Note['history']>[number] = {
    at: options.now,
    kind: 'status',
    by: 'reviewer',
    from: note.status,
    to: 'open',
  };
  if (options.reason) event.note = options.reason;
  const updated: Note = {
    ...note,
    status: 'open',
    updatedAt: options.now,
    revision,
    verifiedAt: null,
    history: [...(note.history ?? []), event],
  };
  return {ok: true, notes: replaceAt(notes, index, updated), note: updated};
}
