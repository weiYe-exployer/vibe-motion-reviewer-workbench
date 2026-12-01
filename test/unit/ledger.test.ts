/** 台账判定纯函数（R6-LEDGER，§3 / §12）。
 *
 * 只锁「三视图互斥」「曾交接派生」这类**语义**，不绑定服务端内部辅助函数的命名
 * 与返回形态（删除/撤回门禁的完整真值表由 `test/integration/ledger.test.ts`
 * 在 HTTP 层覆盖，那里才是真正的可观察契约）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isHistory,
  isReviewQueue,
  isTodo,
  wasHandedOff,
} from '../../src/shared/ledger.ts';
import type {Note, NoteStatus} from '../../src/shared/types.ts';
import {makeNote} from './helpers.ts';

const CREATED = {at: '2026-12-01T00:00:00.000Z', kind: 'created' as const, by: 'reviewer' as const};
const HANDOFF = {
  firstAt: '2026-12-01T00:00:00.000Z',
  lastAt: '2026-12-01T00:00:00.000Z',
  revision: 1,
  channel: 'manual' as const,
};

function note(overrides: Partial<Note> = {}): Note {
  return makeNote(overrides);
}

test('isTodo / isReviewQueue / isHistory 三态互斥且覆盖全部状态', () => {
  const statuses: NoteStatus[] = ['open', 'fixed', 'verified', 'rejected', 'withdrawn', 'superseded'];
  for (const status of statuses) {
    const n = note({status, verifiedAt: status === 'verified' ? '2026-12-01T01:00:00.000Z' : null});
    const hits = [isTodo(n), isReviewQueue(n), isHistory(n)].filter(Boolean).length;
    assert.equal(hits, 1, `状态 ${status} 应恰好命中一个视图，实际 ${hits}`);
  }
  assert.equal(isTodo(note({status: 'open'})), true);
  assert.equal(isReviewQueue(note({status: 'fixed'})), true);
  for (const status of ['verified', 'rejected', 'withdrawn', 'superseded'] as NoteStatus[]) {
    assert.equal(isHistory(note({status})), true, `${status} 应属历史`);
  }
});

test('wasHandedOff：handoff / agentReply / 非 open 状态 / handoff 事件 任一成立', () => {
  assert.equal(wasHandedOff(note({status: 'open', history: [CREATED]})), false, '新版本创建的未交接 open 不算曾交接');
  assert.equal(wasHandedOff(note({status: 'open', handoff: HANDOFF})), true);
  assert.equal(wasHandedOff(note({status: 'open', agentReply: '已处理'})), true);
  assert.equal(wasHandedOff(note({status: 'fixed'})), true);
  assert.equal(
    wasHandedOff(
      note({
        status: 'open',
        history: [CREATED, {at: '2026-12-01T01:00:00.000Z', kind: 'handoff', by: 'reviewer'}],
      }),
    ),
    true,
  );
  // 无台账来源的旧 open：派生判定不得把它当成「确定未交接」的反面证据
  assert.equal(wasHandedOff(note({status: 'open'})), false);
});
