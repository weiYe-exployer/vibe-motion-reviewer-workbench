/** 台账判定：纯函数，服务端、UI、Markdown 三处共用（R6-LEDGER-05/06）。
 *
 * 唯一口径（doc/feedback-ledger-design.md §3）：
 * - 待修复 = `open`；待复核 = `fixed`；历史 = 其余终态。
 * - 「已交接」= 服务端写入的 `handoff`。
 * - 「曾交接」= 派生判定，覆盖升级前没有 `handoff` 标记但进过 Agent 闭环的旧意见。
 *   它**不写盘**，只用于删除/撤回门禁，保证不把交付过的意见当未交接删除。
 * - 「新版本来源」= 服务端在创建时写入的 `created` 事件。旧意见没有它，
 *   普通编辑永远不会补写，因此旧记录不会被「洗白」成确定未交接。
 */

import type {Note, NoteStatus} from './types.ts';

const TERMINAL = new Set<NoteStatus>(['verified', 'rejected', 'withdrawn', 'superseded']);

export function isTodo(note: Note): boolean {
  return note.status === 'open';
}

export function isReviewQueue(note: Note): boolean {
  return note.status === 'fixed';
}

export function isHistory(note: Note): boolean {
  return TERMINAL.has(note.status);
}

export function isTerminalStatus(status: NoteStatus): boolean {
  return TERMINAL.has(status);
}

/** 是否被显式交接（服务端写入的标记）。 */
export function isHandedOff(note: Note): boolean {
  return note.handoff != null;
}

/**
 * 是否**曾**交接（派生，不写盘）。
 *
 * 任一证据成立即为真：显式 `handoff`、Agent 回复、非 `open` 状态、
 * 或历史里出现 `handoff` / `status` 事件。
 */
export function wasHandedOff(note: Note): boolean {
  if (note.handoff != null) return true;
  if (note.agentReply != null) return true;
  if (note.status !== 'open') return true;
  const history = note.history ?? [];
  return history.some((e) => e.kind === 'handoff' || e.kind === 'status');
}

/**
 * 是否有台账来源证据：服务端在创建时写入的 `created` 事件。
 *
 * 旧 v1 意见没有它，因此无论后续怎样编辑都不能被判为「确定未交接」。
 */
export function hasLedgerProvenance(note: Note): boolean {
  return (note.history ?? []).some((e) => e.kind === 'created');
}

/** 是否有其它意见通过替代/复发关系引用本条。 */
export function isReferenced(note: Note, all: readonly Note[]): boolean {
  return all.some(
    (other) =>
      other.id !== note.id &&
      (other.supersedes === note.id || other.supersededBy === note.id || other.recurrenceOf === note.id),
  );
}

export type GateVerdict =
  | {ok: true}
  | {
      ok: false;
      code: 'NOT_DELETABLE' | 'NOT_WITHDRAWABLE' | 'NOT_OPEN' | 'NOT_FIXED' | 'FROZEN';
      reason: string;
    };

export type DeleteVerdict = GateVerdict;

/**
 * 物理删除门禁（§3.1 真值表 + 本批审定）。
 *
 * 仅当同时满足才允许：
 * - 状态为 `open`；
 * - 未被任何其它意见引用；
 * - 有 `created` 台账来源（新版本创建）；
 * - 可确认未交接（无 handoff、无 agentReply、无交接/状态事件）。
 *
 * 其余一律拒绝并引导改用「撤回」。旧意见缺少来源证据时，交接状态未知，
 * 保守禁止删除。
 */
export function canDeleteNote(note: Note, all: readonly Note[]): DeleteVerdict {
  if (note.status !== 'open') {
    return {
      ok: false,
      code: 'NOT_DELETABLE',
      reason: `状态为 ${note.status} 的意见不能删除；历史记录须保留可追溯`,
    };
  }
  if (isReferenced(note, all)) {
    return {
      ok: false,
      code: 'NOT_DELETABLE',
      reason: '该意见被其它意见引用（替代或复发关联），删除会断链',
    };
  }
  if (!hasLedgerProvenance(note)) {
    return {
      ok: false,
      code: 'NOT_DELETABLE',
      reason: '该意见缺少台账来源记录，交接状态未知；保守禁止删除，可改用撤回',
    };
  }
  if (wasHandedOff(note)) {
    return {
      ok: false,
      code: 'NOT_DELETABLE',
      reason: '该意见曾交接给 Agent，不能删除；如需取消请改用撤回',
    };
  }
  return {ok: true};
}

/**
 * 撤回门禁。
 *
 * - `open` / `fixed` 且曾交接 → 允许；
 * - 旧意见（无 `created` 来源）且当前为 `open` / `fixed` → 允许（交接状态未知，保守取消）；
 * - 其余（新版本、未交接）→ 拒绝，引导改用删除。
 */
export function canWithdrawNote(note: Note): GateVerdict {
  if (note.status !== 'open' && note.status !== 'fixed') {
    return {
      ok: false,
      code: 'NOT_WITHDRAWABLE',
      reason: `状态为 ${note.status} 的意见不能撤回；仅待修复或待复核的意见可撤回`,
    };
  }
  if (wasHandedOff(note)) return {ok: true};
  if (!hasLedgerProvenance(note)) return {ok: true};
  return {
    ok: false,
    code: 'NOT_WITHDRAWABLE',
    reason: '该意见尚未交接，可直接删除，无需撤回',
  };
}

/** 可用于替代的接替候选：同合成、`open`、不是自己。 */
export function supersedeCandidates(note: Note, all: readonly Note[]): Note[] {
  return all.filter(
    (other) =>
      other.id !== note.id && other.compositionId === note.compositionId && other.status === 'open',
  );
}

/** 可作为复发来源的意见：已验证。 */
export function recurrenceCandidates(all: readonly Note[], compositionId?: string): Note[] {
  return all.filter(
    (note) =>
      note.status === 'verified' && (compositionId === undefined || note.compositionId === compositionId),
  );
}

// ---------------------------------------------------------------- 两态：完成 / 重开门禁

/**
 * Agent 完成回执门禁（两态，决策 1）。
 *
 * 完成**不以交接或定位可用为前提**（协调裁决）：只要求当前仍是未修正（`open`）。
 * 版本一致性由服务端在 `completeNote` 里按 `expectedRevision` 判定，不在此处。
 */
export function canCompleteNote(note: Note): GateVerdict {
  if (note.status !== 'open') {
    return {
      ok: false,
      code: 'NOT_OPEN',
      reason: `只有未修正的意见可以提交完成回执；该意见当前为 ${note.status}`,
    };
  }
  return {ok: true};
}

/**
 * 手动重开门禁：只做 `fixed → open`；旧终态（verified / rejected / withdrawn /
 * superseded）继续冻结，不可重开。
 */
export function canReopenNote(note: Note): GateVerdict {
  if (note.status === 'fixed') return {ok: true};
  if (isTerminalStatus(note.status)) {
    return {
      ok: false,
      code: 'FROZEN',
      reason: `该意见处于历史终态 ${note.status}，不能重新打开`,
    };
  }
  return {
    ok: false,
    code: 'NOT_FIXED',
    reason: `只有已修改的意见可以重新打开；该意见当前为 ${note.status}`,
  };
}
