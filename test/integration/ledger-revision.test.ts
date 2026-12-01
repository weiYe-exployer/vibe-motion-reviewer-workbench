/** 乐观并发与陈旧写入（R6-LEDGER，§9.3 / §14.2 / §15）。
 *
 * 审计发现两处行为缺陷，本文件把它们钉成契约：
 *
 * 1. **陈旧编辑不得复活已删除记录。** 带 `expectedRevision` 的编辑若目标已不存在，
 *    必须拒绝（409）且**不重新创建**——否则陈旧界面的一次保存会把已删除的意见
 *    「复活」成一条新记录，静默改写台账。
 *    同时保留 v1 兼容：**不带** `expectedRevision` 的 upsert 仍按 v1 语义新建。
 * 2. **动作端点的 `expectedRevision` 必须校验值域。** 非有效值（字符串、负数、
 *    小数、布尔等）→ 400，且 `feedback.json` 字节不变；不能当成「版本不匹配」的 409，
 *    更不能被静默忽略后照常执行动作。
 *
 * 另含同版本并发用例：第一个成功、第二个 409。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {api, json, makeInput, startTestServer, type RawResult} from './helpers.ts';
import {
  createNote,
  handoff,
  ledgerBytes,
  readLedger,
  supersede,
  updateNote,
  withdraw,
} from './ledger-helpers.ts';

/** 期望「拒绝且未落盘」：状态码符合预期，且文件字节完全不变。 */
function assertRejectedUnchanged(
  result: RawResult,
  reviewDir: string,
  before: string,
  expected: number[],
  label: string,
): void {
  assert.ok(
    expected.includes(result.status),
    `${label}：期望 ${expected.join(' / ')}，实际 ${result.status} ${result.body}`,
  );
  assert.equal(ledgerBytes(reviewDir), before, `${label}：被拒绝的请求改动了 feedback.json`);
}

// ================================================================ 1. 陈旧编辑不得复活已删除记录

test('陈旧编辑（expectedRevision）在目标已删除后 → 拒绝且不重建', async () => {
  const s = await startTestServer('rev-stale-after-delete');
  try {
    const created = await createNote(s, {text: '将被删除'});
    const revision = created.revision;
    assert.equal(typeof revision, 'number', '新建记录应有 revision');

    const del = await api(s, 'DELETE', `/api/feedback/${created.id}`);
    assert.equal(del.status, 200, del.body);
    assert.deepEqual(readLedger(s.reviewDir), [], '前置：删除后应为空');

    const before = ledgerBytes(s.reviewDir);
    const res = await updateNote(s, created, {text: '陈旧界面保存', expectedRevision: revision});

    // 409 是「状态冲突」的主语义；404 也可接受（目标不存在）。
    assertRejectedUnchanged(res, s.reviewDir, before, [404, 409], '删除后陈旧编辑');
    assert.deepEqual(readLedger(s.reviewDir), [], '陈旧编辑把已删除的记录重新创建了');
  } finally {
    s.close();
  }
});

test('删除后陈旧编辑（更旧的 revision）同样被拒绝且不重建', async () => {
  const s = await startTestServer('rev-stale-older-after-delete');
  try {
    const created = await createNote(s, {text: '先改一次'});
    const edited = json(await updateNote(s, created, {text: '改过一次'}));
    assert.ok(edited.revision > created.revision, '前置：revision 应递增');

    assert.equal((await api(s, 'DELETE', `/api/feedback/${created.id}`)).status, 200);
    const before = ledgerBytes(s.reviewDir);

    // 拿更旧的 revision（第 1 版）编辑已删除记录
    const res = await updateNote(s, created, {text: '更陈旧的保存', expectedRevision: created.revision});
    assertRejectedUnchanged(res, s.reviewDir, before, [404, 409], '更陈旧 revision 的编辑');
    assert.deepEqual(readLedger(s.reviewDir), []);
  } finally {
    s.close();
  }
});

test('v1 兼容：不带 expectedRevision 的 upsert 仍按 v1 语义新建', async () => {
  const s = await startTestServer('rev-v1-upsert-compat');
  try {
    const created = await createNote(s, {text: '先建后删'});
    assert.equal((await api(s, 'DELETE', `/api/feedback/${created.id}`)).status, 200);

    // v1 行为：未知 id + 无 expectedRevision → 新建（服务端保留客户端 id）
    const res = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({id: created.id, text: 'v1 upsert 重建'}),
    );
    assert.equal(res.status, 200, `v1 upsert 应保持兼容，实际 ${res.status} ${res.body}`);
    const revived = json(res);
    assert.equal(revived.id, created.id);
    assert.equal(revived.status, 'open');
    assert.equal(readLedger(s.reviewDir).length, 1);
  } finally {
    s.close();
  }
});

test('目标存在但 revision 陈旧 → 409 REVISION_CONFLICT，字节不变（不误删）', async () => {
  const s = await startTestServer('rev-stale-existing');
  try {
    const created = await createNote(s, {text: '基线'});
    const bumped = json(await updateNote(s, created, {text: '别人改过'}));
    assert.ok(bumped.revision > created.revision);

    const before = ledgerBytes(s.reviewDir);
    const res = await updateNote(s, created, {text: '用旧版本覆盖', expectedRevision: created.revision});
    assert.equal(res.status, 409, res.body);
    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的陈旧写改动了文件');
    assert.equal(readLedger(s.reviewDir)[0].text, '别人改过', '陈旧写覆盖了新内容');
  } finally {
    s.close();
  }
});

// ================================================================ 2. 动作端点 expectedRevision 值域

/** 每个动作端点的「合法请求体 + 非法 expectedRevision」。 */
type ActionCase = {
  label: string;
  /** 准备一条可用于该动作的记录，返回 id 与当前 revision。 */
  prepare: (s: Awaited<ReturnType<typeof startTestServer>>) => Promise<{id: string; revision: number}>;
  send: (s: Awaited<ReturnType<typeof startTestServer>>, id: string, expectedRevision: unknown) => Promise<RawResult>;
};

const INVALID_REVISIONS: Array<{value: unknown; label: string}> = [
  {value: 'abc', label: '字符串'},
  {value: '1', label: '数字字符串'},
  {value: -1, label: '负数'},
  {value: 1.5, label: '小数'},
  {value: true, label: '布尔'},
  {value: {}, label: '对象'},
  // 显式 null 不是「省略」：字段一旦出现就必须是非负安全整数，否则 400。
  // 只有**完全没有该字段**才按「未提供」兼容处理（见下方 v1 upsert 与合法路径用例）。
  {value: null, label: '显式 null'},
];

function actionCases(): ActionCase[] {
  return [
    {
      label: 'handoff',
      prepare: async (s) => {
        const note = await createNote(s, {text: '待交接'});
        return {id: note.id, revision: note.revision};
      },
      send: (s, id, expectedRevision) => handoff(s, id, {channel: 'manual', expectedRevision}),
    },
    {
      label: 'withdraw',
      prepare: async (s) => {
        const note = await createNote(s, {text: '待撤回'});
        assert.equal((await handoff(s, note.id)).status, 200);
        const disk = readLedger(s.reviewDir).find((n) => n.id === note.id)!;
        return {id: note.id, revision: disk.revision};
      },
      send: (s, id, expectedRevision) => withdraw(s, id, {expectedRevision}),
    },
    {
      label: 'supersede',
      prepare: async (s) => {
        const old = await createNote(s, {text: '旧项'});
        await createNote(s, {text: '接替方'});
        return {id: old.id, revision: old.revision};
      },
      send: (s, id, expectedRevision) => {
        // supersede 需要 by；非法 expectedRevision 必须在执行前被拦下。
        const successor = readLedger(s.reviewDir).find((n) => n.text === '接替方');
        return supersede(s, id, successor.id, {expectedRevision});
      },
    },
  ];
}

for (const action of actionCases()) {
  test(`${action.label}：非有效 expectedRevision → 400，且 feedback.json 字节不变`, async () => {
    const s = await startTestServer(`rev-invalid-${action.label}`);
    try {
      const {id} = await action.prepare(s);
      for (const bad of INVALID_REVISIONS) {
        const before = ledgerBytes(s.reviewDir);
        const res = await action.send(s, id, bad.value);
        assert.equal(
          res.status,
          400,
          `${action.label} 的 expectedRevision=${bad.label} 应 400，实际 ${res.status} ${res.body}`,
        );
        assert.equal(
          ledgerBytes(s.reviewDir),
          before,
          `${action.label} 的非法 expectedRevision=${bad.label} 改动了文件`,
        );
      }
      // 全程没有任何动作生效：状态仍是 open，且没有新增 handoff 以外的副作用。
      const disk = readLedger(s.reviewDir).find((n) => n.id === id)!;
      assert.equal(disk.status, 'open', `${action.label} 在非法 expectedRevision 下仍执行了动作`);
      if (action.label !== 'withdraw') {
        // withdraw 的前置本身就要先交接，因此只对非 withdraw 断言「没有写入 handoff」。
        assert.equal(disk.handoff ?? null, null, '非法请求仍写入了 handoff');
      }
    } finally {
      s.close();
    }
  });
}

test('动作端点：合法且匹配的 expectedRevision 正常执行；不匹配的整数 → 409', async () => {
  const s = await startTestServer('rev-action-valid');
  try {
    const note = await createNote(s, {text: '版本匹配检查'});
    const before = ledgerBytes(s.reviewDir);

    const mismatch = await handoff(s, note.id, {channel: 'manual', expectedRevision: note.revision + 5});
    assert.equal(mismatch.status, 409, `不匹配的整数 revision 应 409，实际 ${mismatch.status} ${mismatch.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);

    const ok = await handoff(s, note.id, {channel: 'manual', expectedRevision: note.revision});
    assert.equal(ok.status, 200, ok.body);
    assert.ok(json(ok).handoff, '匹配的 expectedRevision 应执行交接');
  } finally {
    s.close();
  }
});

// ================================================================ 3. 同版本并发

test('同版本并发更新：第一个成功，第二个 409（不互相覆盖）', async () => {
  const s = await startTestServer('rev-concurrent-same');
  try {
    const created = await createNote(s, {text: '并发基线'});
    const revision = created.revision;

    const first = await updateNote(s, created, {text: '第一个写', expectedRevision: revision});
    assert.equal(first.status, 200, first.body);

    const before = ledgerBytes(s.reviewDir);
    const second = await updateNote(s, created, {text: '第二个写', expectedRevision: revision});
    assert.equal(second.status, 409, `第二个同版本写应 409，实际 ${second.status} ${second.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before, '第二个同版本写改动了文件');
    assert.equal(readLedger(s.reviewDir)[0].text, '第一个写', '第二个写覆盖了第一个');
  } finally {
    s.close();
  }
});

test('同版本并发（真正并行发出）：恰一个成功，落盘内容与成功者一致', async () => {
  const s = await startTestServer('rev-concurrent-race');
  try {
    const created = await createNote(s, {text: '并行基线'});
    const revision = created.revision;

    const results = await Promise.all([
      updateNote(s, created, {text: '并行 A', expectedRevision: revision}),
      updateNote(s, created, {text: '并行 B', expectedRevision: revision}),
    ]);
    const ok = results.filter((r) => r.status === 200);
    const conflict = results.filter((r) => r.status === 409);
    assert.equal(ok.length, 1, `应恰有一个成功，实际 ${results.map((r) => r.status).join('/')}`);
    assert.equal(conflict.length, 1, `应恰有一个 409，实际 ${results.map((r) => r.status).join('/')}`);

    const winner = json(ok[0]).text;
    assert.equal(readLedger(s.reviewDir)[0].text, winner, '落盘内容与成功者不一致');
  } finally {
    s.close();
  }
});
