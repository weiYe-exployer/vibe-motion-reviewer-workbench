/** 完成回执与手动重开（集成：进程内服务 + 真实 HTTP + 真实磁盘）。
 *
 * 依据协调裁决（[feedback-resolution-and-anchors.md §协调裁决]）：
 * - 两态存储投影：`open` = 未修正，`fixed` = 已修改；`verified`/`rejected` 旧历史可读。
 * - `POST /:id/complete` 使用同一 ID；`expectedRevision` 必填非负安全整数；`summary` 非空；
 *   不以交接或定位可用为前提；读取不自动交接。
 * - 重复或并发完成时，后到的写入 409，且失败不改历史、不改原文件字节。
 * - `POST /:id/reopen` 只做 `fixed → open`；保留回执与历史；旧终态仍冻结。
 * - 旧通用状态 API 保留兼容，且与 Agent 回执路径可区分。
 *
 * 断言只落在 HTTP 状态码 + `feedback.json` 字节/字段 + `feedback.md` 文本。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {api, json, makeInput, startTestServer, freshReviewDir, type TestServer} from './helpers.ts';
import {
  complete,
  feedbackJsonPath,
  findNote,
  fingerprintWith,
  fakeJsxAnchor,
  ledgerBytes,
  leftoverTemps,
  legacyNote,
  mdText,
  readLedger,
  readReceipt,
  reopen,
  seedNotes,
} from './resolution-helpers.ts';

function revisionOf(note: any): number {
  return typeof note.revision === 'number' ? note.revision : 0;
}

function codeOf(result: {body: string}): string | null {
  try {
    const body = JSON.parse(result.body) as {code?: unknown};
    return typeof body.code === 'string' ? body.code : null;
  } catch {
    return null;
  }
}

async function createOpen(server: TestServer, overrides: Record<string, unknown> = {}): Promise<any> {
  const res = await api(server, 'POST', '/api/feedback', makeInput(overrides));
  assert.equal(res.status, 200, res.body);
  return json(res);
}

async function todoIds(server: TestServer): Promise<string[]> {
  const res = await api(server, 'GET', '/api/feedback?view=todo');
  assert.equal(res.status, 200, res.body);
  return (json(res).notes as any[]).map((n) => n.id).sort();
}

async function handoffMd(server: TestServer): Promise<string> {
  const res = await api(server, 'GET', '/api/feedback/handoff.md');
  assert.equal(res.status, 200, res.body);
  return res.body;
}

// ================================================================ 完成回执

test('C-01 未修正直接完成（无需先交接）：变已修改、写入回执、createdAt 不变、revision+1', async () => {
  const s = await startTestServer('res-complete-basic');
  try {
    const created = await createOpen(s, {text: '把信标改成红色'});
    assert.equal(created.handoff ?? null, null, '前置：新意见未交接');

    const res = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '已把信标内圈改成红色',
    });
    assert.equal(res.status, 200, `完成应成功（不以交接为前提）：${res.status} ${res.body}`);
    const updated = json(res);

    assert.equal(updated.id, created.id, '完成必须沿用同一意见 ID');
    assert.equal(updated.status, 'fixed', `完成应进入已修改（fixed），实际 ${updated.status}`);
    assert.equal(updated.createdAt, created.createdAt, '完成不得改 createdAt');
    assert.ok(revisionOf(updated) > revisionOf(created), '完成应推进 revision');

    const receipt = readReceipt(updated);
    assert.equal(receipt.present, true, '完成应写入回执');
    assert.equal(receipt.summary, '已把信标内圈改成红色', '回执缺修改摘要');
    assert.ok(receipt.at && !Number.isNaN(Date.parse(receipt.at)), '回执缺时间');
    assert.equal(receipt.fromRevision, revisionOf(created), '回执应记录 Agent 开始处理时的版本');

    const disk = findNote(s.reviewDir, created.id);
    assert.equal(disk.status, 'fixed');
    assert.equal(readReceipt(disk).summary, '已把信标内圈改成红色');
    assert.equal(readLedger(s.reviewDir).length, 1, '完成不得新增记录');
  } finally {
    s.close();
  }
});

test('C-02 以陈旧版本完成 → 409，字节不变，意见仍未修正', async () => {
  const s = await startTestServer('res-complete-stale');
  try {
    const created = await createOpen(s, {text: '原始验收要求'});
    const startedAt = revisionOf(created);
    // 审阅者在 Agent 开始后改了验收要求。
    const edited = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({id: created.id, text: '改后的验收要求', expectedRevision: startedAt}),
    );
    assert.equal(edited.status, 200, edited.body);

    const before = ledgerBytes(s.reviewDir);
    const res = await complete(s, created.id, {
      expectedRevision: startedAt,
      summary: '按旧要求改完了',
    });
    assert.equal(res.status, 409, `陈旧版本完成应 409，实际 ${res.status} ${res.body}`);
    assert.equal(codeOf(res), 'REVISION_CONFLICT', `错误码应可诊断：${res.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的完成改动了文件');

    const disk = findNote(s.reviewDir, created.id);
    assert.equal(disk.status, 'open', '陈旧版本完成不得关闭意见');
    assert.equal(disk.text, '改后的验收要求', '完成不得覆盖审阅者的修改');
    assert.equal(readReceipt(disk).present, false, '被拒绝的完成不得留下回执');
  } finally {
    s.close();
  }
});

test('C-03 同一版本重复完成：第二次 409，不产生第二条回执', async () => {
  const s = await startTestServer('res-complete-idempotent');
  try {
    const created = await createOpen(s, {text: '重复完成'});
    const first = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '第一次完成',
    });
    assert.equal(first.status, 200, first.body);

    const afterFirst = ledgerBytes(s.reviewDir);
    const second = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '第二次完成',
    });
    assert.equal(second.status, 409, `重复完成应 409，实际 ${second.status} ${second.body}`);
    assert.equal(ledgerBytes(s.reviewDir), afterFirst, '重复完成改动了文件');

    const disk = findNote(s.reviewDir, created.id);
    assert.equal(disk.status, 'fixed');
    assert.equal(readReceipt(disk).summary, '第一次完成', '回执被第二次提交覆盖');
    const history = Array.isArray(disk.history) ? disk.history : [];
    const completions = history.filter((e: any) => e?.by === 'agent');
    assert.equal(completions.length, 1, `只应有一条 Agent 完成事件，实际 ${JSON.stringify(history)}`);
  } finally {
    s.close();
  }
});

test('C-04 已修改意见再次完成：409，且不得回到未修正', async () => {
  const s = await startTestServer('res-complete-twice');
  try {
    const created = await createOpen(s, {text: '再次完成'});
    const first = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '第一次',
    });
    assert.equal(first.status, 200, first.body);
    const fixed = json(first);

    const before = ledgerBytes(s.reviewDir);
    const again = await complete(s, created.id, {
      expectedRevision: revisionOf(fixed),
      summary: '再完成一次',
    });
    assert.equal(again.status, 409, `已完成意见再次完成应 409，实际 ${again.status} ${again.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);

    const disk = findNote(s.reviewDir, created.id);
    assert.equal(disk.status, 'fixed', '再次完成不得把意见改回未修正');
    assert.equal(readReceipt(disk).summary, '第一次', '回执被覆盖');
  } finally {
    s.close();
  }
});

test('C-05 完成与审阅者编辑并发：恰有一方成功，失败方 409，JSON 合法无半截', async () => {
  const s = await startTestServer('res-complete-concurrent');
  try {
    const created = await createOpen(s, {text: '并发'});
    const rev = revisionOf(created);

    const [done, edited] = await Promise.all([
      complete(s, created.id, {expectedRevision: rev, summary: '并发完成'}),
      api(
        s,
        'POST',
        '/api/feedback',
        makeInput({id: created.id, text: '并发编辑', expectedRevision: rev}),
      ),
    ]);

    const statuses = [done.status, edited.status].sort();
    assert.deepEqual(statuses, [200, 409], `并发应恰有一方成功，实际 ${statuses}：${done.body} / ${edited.body}`);

    // 文件必须始终是合法 JSON，且只有一条记录。
    const disk = readLedger(s.reviewDir);
    assert.equal(disk.length, 1);
    const note = disk[0];
    const receipt = readReceipt(note);
    if (done.status === 200) {
      assert.equal(note.status, 'fixed');
      assert.equal(receipt.summary, '并发完成');
      assert.equal(note.text, '并发', '失败方的编辑不得混进完成的记录');
    } else {
      assert.equal(note.status, 'open');
      assert.equal(note.text, '并发编辑');
      assert.equal(receipt.present, false);
    }
  } finally {
    s.close();
  }
});

test('C-06 未修正完成与定位失效无关：锚点漂移仍可完成，状态不受定位影响', async () => {
  const s = await startTestServer('res-complete-anchor-drift');
  try {
    // 指纹里的 jsxAnchor 指向当前构建不存在的定义（模拟源码已改）。
    const drifted = fingerprintWith(fakeJsxAnchor({definitionId: 'src/index.tsx:999:9'}));
    const created = await createOpen(s, {text: '锚点已漂移', fingerprint: drifted});
    const beforeAnchor = JSON.stringify(created.fingerprint);

    const res = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '改了代码，锚点位置也变了',
    });
    assert.equal(res.status, 200, `定位失效不得阻止完成：${res.status} ${res.body}`);
    const disk = findNote(s.reviewDir, created.id);
    assert.equal(disk.status, 'fixed');
    assert.equal(JSON.stringify(disk.fingerprint), beforeAnchor, '完成不得改动原始锚点');
    assert.deepEqual(disk.frameAnchor, created.frameAnchor, '完成不得改动帧锚');
  } finally {
    s.close();
  }
});

test('C-07 完成不存在的意见 → 404，不写任何文件', async () => {
  const s = await startTestServer('res-complete-missing');
  try {
    await createOpen(s, {text: '基线'});
    const before = ledgerBytes(s.reviewDir);
    const res = await complete(s, 'no-such-id', {expectedRevision: 1, summary: '悬空完成'});
    assert.equal(res.status, 404, `不存在意见应 404，实际 ${res.status} ${res.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('C-08 完成回执缺 summary / 缺 expectedRevision / 版本非法 → 400，状态不变', async () => {
  const s = await startTestServer('res-complete-invalid');
  try {
    const created = await createOpen(s, {text: '参数校验'});
    const before = ledgerBytes(s.reviewDir);

    const cases: Array<[string, Record<string, unknown>]> = [
      ['缺 summary', {expectedRevision: revisionOf(created)}],
      ['空 summary', {expectedRevision: revisionOf(created), summary: '   '}],
      ['缺 expectedRevision', {summary: '有摘要'}],
      ['负 expectedRevision', {expectedRevision: -1, summary: '有摘要'}],
      ['小数 expectedRevision', {expectedRevision: 1.5, summary: '有摘要'}],
      ['字符串 expectedRevision', {expectedRevision: '1', summary: '有摘要'}],
      ['null expectedRevision', {expectedRevision: null, summary: '有摘要'}],
    ];
    for (const [label, body] of cases) {
      const res = await complete(s, created.id, body);
      assert.equal(res.status, 400, `${label} 应 400，实际 ${res.status} ${res.body}`);
      assert.equal(ledgerBytes(s.reviewDir), before, `${label}：被拒绝的请求改动了文件`);
    }
    assert.equal(findNote(s.reviewDir, created.id).status, 'open');
  } finally {
    s.close();
  }
});

test('C-09 完成不自动交接，读取也不产生交接；完成即移出待办与交接文档', async () => {
  const s = await startTestServer('res-complete-todo');
  try {
    const created = await createOpen(s, {text: '待办成员变化'});
    // 读取列表 / 交接文档不得记交接
    await api(s, 'GET', '/api/feedback');
    await api(s, 'GET', '/api/feedback?view=todo');
    await handoffMd(s);
    assert.equal(findNote(s.reviewDir, created.id).handoff ?? null, null, '读取产生了交接标记');

    assert.deepEqual(await todoIds(s), [created.id], '完成前应仍在待办');
    assert.match(await handoffMd(s), /待办成员变化/);

    const res = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '已完成',
    });
    assert.equal(res.status, 200, res.body);

    // 同一进程内立即生效，无需重启。
    assert.deepEqual(await todoIds(s), [], '已修改意见仍留在待办');
    assert.doesNotMatch(await handoffMd(s), /待办成员变化/, '已修改意见仍出现在交接文档');
    assert.equal(findNote(s.reviewDir, created.id).handoff ?? null, null, '完成不得写交接');
  } finally {
    s.close();
  }
});

test('C-10 完成与旧通用状态 API 可区分：后者不写回执', async () => {
  const s = await startTestServer('res-complete-legacy-path');
  try {
    const created = await createOpen(s, {text: '旧路径'});
    const legacy = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({id: created.id, status: 'fixed', expectedRevision: revisionOf(created)}),
    );
    assert.equal(legacy.status, 200, `旧通用状态 API 必须保持兼容：${legacy.status} ${legacy.body}`);
    const note = findNote(s.reviewDir, created.id);
    assert.equal(note.status, 'fixed');
    assert.equal(readReceipt(note).present, false, '旧通用状态 API 不得写 Agent 回执');
  } finally {
    s.close();
  }
});

test('C-11 完成写盘失败：原文件字节不变，无残留临时文件', async () => {
  const s = await startTestServer('res-complete-atomic');
  try {
    const created = await createOpen(s, {text: '原子性'});
    const before = ledgerBytes(s.reviewDir);

    const original = fs.renameSync;
    fs.renameSync = ((...args: Parameters<typeof fs.renameSync>) => {
      const err = new Error('注入的写盘失败') as NodeJS.ErrnoException;
      err.code = 'EIO';
      throw err;
    }) as typeof fs.renameSync;
    let status: number;
    try {
      status = (await complete(s, created.id, {
        expectedRevision: revisionOf(created),
        summary: '写盘失败',
      })).status;
    } finally {
      fs.renameSync = original;
    }

    assert.ok(status >= 500, `写盘失败应报错，实际 ${status}`);
    assert.equal(ledgerBytes(s.reviewDir), before, '写盘失败后 JSON 被改动');
    assert.deepEqual(leftoverTemps(s.reviewDir), [], '写失败后残留了临时文件');
    assert.equal(findNote(s.reviewDir, created.id).status, 'open');
  } finally {
    s.close();
  }
});

test('C-12 完成 / 重开端点同样受 Host / Origin 同源限制', async () => {
  const s = await startTestServer('res-complete-origin');
  try {
    const created = await createOpen(s, {text: '同源校验'});
    const before = ledgerBytes(s.reviewDir);
    const {raw} = await import('./helpers.ts');

    const forged = await raw(s.port, {
      path: `/api/feedback/${created.id}/complete`,
      method: 'POST',
      headers: {'content-type': 'application/json', origin: 'http://evil.example', host: `127.0.0.1:${s.port}`},
      body: JSON.stringify({expectedRevision: revisionOf(created), summary: 'x'}),
    });
    assert.equal(forged.status, 403, `跨源完成应 403，实际 ${forged.status} ${forged.body}`);

    const forgedReopen = await raw(s.port, {
      path: `/api/feedback/${created.id}/reopen`,
      method: 'POST',
      headers: {'content-type': 'application/json', origin: 'http://evil.example', host: `127.0.0.1:${s.port}`},
      body: JSON.stringify({expectedRevision: revisionOf(created)}),
    });
    assert.equal(forgedReopen.status, 403, `跨源重开应 403，实际 ${forgedReopen.status}`);

    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的跨源请求改动了文件');

    // 同源请求（api() 自动带正确 Origin）应成功。
    const ok = await complete(s, created.id, {expectedRevision: revisionOf(created), summary: '同源完成'});
    assert.equal(ok.status, 200, `正常同源请求应成功：${ok.status} ${ok.body}`);
  } finally {
    s.close();
  }
});

// ================================================================ 手动重开

test('R-01 已修改手动重开：回到未修正、回执与历史保留、revision+1、重新进入待办', async () => {
  const s = await startTestServer('res-reopen-basic');
  try {
    const created = await createOpen(s, {text: '重开验证'});
    const done = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '改过了，但没改对',
      verification: 'npm run typecheck',
    });
    assert.equal(done.status, 200, done.body);
    const fixed = json(done);
    const historyBefore = JSON.stringify(fixed.history ?? []);

    const res = await reopen(s, created.id, {expectedRevision: revisionOf(fixed)});
    assert.equal(res.status, 200, `重开应成功：${res.status} ${res.body}`);
    const reopened = json(res);

    assert.equal(reopened.status, 'open', `重开应回到未修正，实际 ${reopened.status}`);
    assert.ok(revisionOf(reopened) > revisionOf(fixed), '重开应推进 revision');
    assert.equal(reopened.createdAt, created.createdAt);

    const receipt = readReceipt(reopened);
    assert.equal(receipt.present, true, '重开不得清空 Agent 回执');
    assert.equal(receipt.summary, '改过了，但没改对', '重开丢失修改摘要');

    const history = JSON.stringify(reopened.history ?? []);
    assert.ok(
      history.length >= historyBefore.length,
      '重开不得裁剪历史',
    );
    assert.ok(history.includes('改过了，但没改对'), '历史里应仍能查到修改摘要');

    // 重新进入待办与交接文档。
    assert.deepEqual(await todoIds(s), [created.id], '重开后应回到待办');
    assert.match(await handoffMd(s), /重开验证/);
  } finally {
    s.close();
  }
});

test('R-02 重开要求 expectedRevision：缺省 / 非法 → 400，字节不变', async () => {
  const s = await startTestServer('res-reopen-revision');
  try {
    const created = await createOpen(s, {text: '重开版本'});
    const done = await complete(s, created.id, {expectedRevision: revisionOf(created), summary: '完成'});
    assert.equal(done.status, 200, done.body);
    const before = ledgerBytes(s.reviewDir);

    for (const body of [{}, {expectedRevision: -1}, {expectedRevision: '2'}, {expectedRevision: null}]) {
      const res = await reopen(s, created.id, body);
      assert.equal(res.status, 400, `重开缺省/非法 expectedRevision 应 400，实际 ${res.status} ${res.body}`);
      assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的重开改动了文件');
    }
  } finally {
    s.close();
  }
});

test('R-03 陈旧版本重开 → 409，字节不变，仍为已修改', async () => {
  const s = await startTestServer('res-reopen-stale');
  try {
    const created = await createOpen(s, {text: '陈旧重开'});
    const done = await complete(s, created.id, {expectedRevision: revisionOf(created), summary: '完成'});
    assert.equal(done.status, 200, done.body);
    const fixed = json(done);

    const before = ledgerBytes(s.reviewDir);
    const stale = await reopen(s, created.id, {expectedRevision: revisionOf(created)});
    assert.equal(stale.status, 409, `陈旧重开应 409，实际 ${stale.status} ${stale.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);
    assert.equal(findNote(s.reviewDir, created.id).status, 'fixed');
    assert.ok(revisionOf(fixed) > revisionOf(created));
  } finally {
    s.close();
  }
});

test('R-04 未修正意见不能重开 → 409，状态与字节不变', async () => {
  const s = await startTestServer('res-reopen-open');
  try {
    const created = await createOpen(s, {text: '本来就是未修正'});
    const before = ledgerBytes(s.reviewDir);
    const res = await reopen(s, created.id, {expectedRevision: revisionOf(created)});
    assert.equal(res.status, 409, `未修正重开应 409，实际 ${res.status} ${res.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);
    assert.equal(findNote(s.reviewDir, created.id).status, 'open');
  } finally {
    s.close();
  }
});

test('R-05 旧终态不可重开：verified / rejected / withdrawn / superseded 全部 409 且冻结', async () => {
  const s = await startTestServer('res-reopen-terminal');
  try {
    // verified：走完整状态机（旧通用 API）。
    const openA = await createOpen(s, {text: 'verified'});
    const fixedA = json(await api(s, 'POST', '/api/feedback', makeInput({id: openA.id, status: 'fixed', expectedRevision: revisionOf(openA)})));
    const verified = json(await api(s, 'POST', '/api/feedback', makeInput({id: openA.id, status: 'verified', expectedRevision: revisionOf(fixedA)})));
    assert.equal(verified.status, 'verified');

    // rejected
    const openB = await createOpen(s, {text: 'rejected'});
    const fixedB = json(await api(s, 'POST', '/api/feedback', makeInput({id: openB.id, status: 'fixed', expectedRevision: revisionOf(openB)})));
    const rejected = json(await api(s, 'POST', '/api/feedback', makeInput({id: openB.id, status: 'rejected', expectedRevision: revisionOf(fixedB)})));
    assert.equal(rejected.status, 'rejected');

    // withdrawn：需曾交接。
    const openC = await createOpen(s, {text: 'withdrawn'});
    assert.equal((await api(s, 'POST', `/api/feedback/${openC.id}/handoff`, {channel: 'manual'})).status, 200);
    const withdrawn = json(await api(s, 'POST', `/api/feedback/${openC.id}/withdraw`, {}));
    assert.equal(withdrawn.status, 'withdrawn');

    // superseded
    const openD = await createOpen(s, {text: 'superseded 旧'});
    const openE = await createOpen(s, {text: 'superseded 新'});
    assert.equal((await api(s, 'POST', `/api/feedback/${openD.id}/supersede`, {by: openE.id})).status, 200);

    const before = ledgerBytes(s.reviewDir);
    for (const id of [openA.id, openB.id, openC.id, openD.id]) {
      const res = await reopen(s, id, {});
      assert.equal(res.status, 409, `${id} 属终态，重开应 409，实际 ${res.status} ${res.body}`);
    }
    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的终态重开改动了文件');
  } finally {
    s.close();
  }
});

test('R-06 重开不存在的意见 → 404，不写文件', async () => {
  const s = await startTestServer('res-reopen-missing');
  try {
    const created = await createOpen(s, {text: '基线'});
    const before = ledgerBytes(s.reviewDir);
    const res = await reopen(s, 'no-such-id', {expectedRevision: revisionOf(created)});
    assert.equal(res.status, 404, `不存在意见重开应 404，实际 ${res.status} ${res.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

// ================================================================ 兼容与只读

test('CMP-01 旧 open 可直接完成，旧文件字段不被迁移，读取字节不变', async () => {
  const reviewDir = freshReviewDir('res-compat-legacy');
  const bytes = seedNotes(reviewDir, [legacyNote()]);
  const s = await startTestServer('res-compat-legacy', {reviewDir});
  try {
    const list = await api(s, 'GET', '/api/feedback');
    assert.equal(list.status, 200, list.body);
    assert.equal(ledgerBytes(s.reviewDir), bytes, '读取旧文件时被改写');

    const res = await complete(s, 'legacy-1', {expectedRevision: 0, summary: '旧意见已完成'});
    assert.equal(res.status, 200, `旧 open 应可直接完成：${res.status} ${res.body}`);
    const disk = findNote(s.reviewDir, 'legacy-1');
    assert.equal(disk.status, 'fixed');
    assert.equal(disk.createdAt, '2026-11-30T00:00:00.000Z', '完成改动了旧 createdAt');
    assert.equal(disk.text, '旧意见', '完成改动了旧正文');
    assert.equal(readReceipt(disk).summary, '旧意见已完成');
  } finally {
    s.close();
  }
});

test('CMP-02 完成回执进入 feedback.md 派生投影，且重复渲染字节相同', async () => {
  const s = await startTestServer('res-md-receipt');
  try {
    const created = await createOpen(s, {text: '投影可读'});
    const res = await complete(s, created.id, {
      expectedRevision: revisionOf(created),
      summary: '已修正说明',
    });
    assert.equal(res.status, 200, res.body);

    const md = mdText(s.reviewDir);
    assert.match(md, /已修正说明/, 'feedback.md 应可读到完成回执');
    assert.match(md, /fixed/, 'feedback.md 应可读到已修改状态');

    const first = mdText(s.reviewDir);
    await api(s, 'GET', '/api/feedback');
    assert.equal(mdText(s.reviewDir), first, 'MD 渲染不幂等');
  } finally {
    s.close();
  }
});

test('CMP-03 完成 / 重开只写 review 目录，不产生额外文件', async () => {
  const s = await startTestServer('res-source-readonly');
  try {
    const created = await createOpen(s, {text: '源码只读'});
    const before = new Set(fs.readdirSync(s.reviewDir));

    const done = await complete(s, created.id, {expectedRevision: revisionOf(created), summary: '完成'});
    assert.equal(done.status, 200, done.body);
    const fixed = json(done);
    assert.equal((await reopen(s, created.id, {expectedRevision: revisionOf(fixed)})).status, 200);

    // 写入面只有 feedback.json / feedback.md 与锁文件；不新增 sidecar、不写源码。
    const after = fs.readdirSync(s.reviewDir);
    for (const name of after) {
      const known =
        name.startsWith('feedback.') ||
        name.startsWith('.feedback.') ||
        name === 'timeline.json' ||
        name.startsWith('.server.lock');
      assert.ok(known || before.has(name), `review 目录出现意料之外的文件：${name}`);
    }
  } finally {
    s.close();
  }
});

test('CMP-04 完成与重开不改动帧锚、指纹与替代/复发关联字段', async () => {
  const s = await startTestServer('res-preserve-fields');
  try {
    const fingerprint = fingerprintWith(fakeJsxAnchor());
    const created = await createOpen(s, {text: '字段保真', fingerprint});
    const done = await complete(s, created.id, {expectedRevision: revisionOf(created), summary: '完成'});
    assert.equal(done.status, 200, done.body);
    const fixed = json(done);
    assert.deepEqual(fixed.frameAnchor, created.frameAnchor);
    assert.deepEqual(fixed.fingerprint, created.fingerprint);
    assert.equal(fixed.supersededBy ?? null, null);
    assert.equal(fixed.supersedes ?? null, null);
    assert.equal(fixed.recurrenceOf ?? null, null);

    const reopened = json(await reopen(s, created.id, {expectedRevision: revisionOf(fixed)}));
    assert.deepEqual(reopened.frameAnchor, created.frameAnchor);
    assert.deepEqual(reopened.fingerprint, created.fingerprint);
  } finally {
    s.close();
  }
});
