/** 台账式意见管理（R6-LEDGER）核心契约（集成，进程内服务 + 真实 HTTP + 真实磁盘）。
 *
 * 覆盖总指挥审定口径（[实现设计](../../doc/feedback-ledger-design.md)）：
 * - 编辑沿用原 ID；交接后修订保留前后值与时间；
 * - `fixed` 不自动 `verified`；`verified` 冻结、终态写请求 409；
 * - 同元素独立意见共存，创建时间与元素身份不触发自动替代；
 * - 显式替代：双方 open、同合成、不同 ID、旧项只被替代一次、接替方无前任、禁止成环；
 * - 交接只由单条显式确认产生；已交接不可删、可撤回；未交接可删；
 * - 无台账来源的旧 open 视为「交接状态未知」，禁止物理删除、允许撤回；
 * - 复发只关联已验证旧条目；
 * - 视图 `?view=todo|review|history` 与只读 `handoff.md`。
 *
 * 断言面优先落在 HTTP 状态码 + `feedback.json` 字节/字段 + `feedback.md` 文本，
 * 不绑定未审定的响应包装形态。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  api,
  json,
  makeInput,
  startTestServer,
  freshReviewDir,
  MINI,
  type TestServer,
} from './helpers.ts';
import {
  bodyOf,
  createNote,
  elementFingerprint,
  errorCode,
  expectedViews,
  feedbackJsonPath,
  handoff,
  idsOf,
  ledgerBytes,
  listView,
  makeFixed,
  makeRejected,
  makeVerified,
  mdText,
  mentionsCode,
  readLedger,
  supersede,
  updateNote,
  withdraw,
} from './ledger-helpers.ts';

const OTHER_COMP = {
  id: 'Other-16x9',
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 90,
  folderName: null,
};

function anchorAt(frame: number, shotId = MINI.id) {
  return {
    absoluteFrame: frame,
    shotId,
    shotRelativeFrame: frame,
    actId: null,
    actRelativeFrame: null,
  };
}

// ================================================================ R6-LEDGER-01 编辑沿用原 ID

test('L01-01 以原 ID 更正措辞：同一 ID、createdAt 不变、updatedAt 变化、数组长度不变', async () => {
  const s = await startTestServer('ledger-edit-same-id');
  try {
    const created = await createNote(s, {text: '初版措辞'});
    const res = await updateNote(s, created, {text: '更正后的措辞'});
    assert.equal(res.status, 200, res.body);
    const updated = json(res);

    assert.equal(updated.id, created.id);
    assert.equal(updated.createdAt, created.createdAt);
    assert.equal(updated.text, '更正后的措辞');
    assert.notEqual(updated.updatedAt, undefined);

    const disk = readLedger(s.reviewDir);
    assert.equal(disk.length, 1, '编辑不得产生第二条记录');
    assert.equal(disk[0].id, created.id);
    assert.equal(disk[0].text, '更正后的措辞');
  } finally {
    s.close();
  }
});

test('L01-02 已交接后改验收要求：保留修订前后内容与时间，不裁剪历史', async () => {
  const s = await startTestServer('ledger-edit-after-handoff');
  try {
    const created = await createNote(s, {text: '验收要求 A'});
    const h = await handoff(s, created.id);
    assert.equal(h.status, 200, h.body);

    const first = await updateNote(s, json(h), {text: '验收要求 B'});
    assert.equal(first.status, 200, first.body);
    const second = await updateNote(s, json(first), {text: '验收要求 C'});
    assert.equal(second.status, 200, second.body);

    const note = readLedger(s.reviewDir).find((n) => n.id === created.id);
    assert.ok(note, '记录丢失');
    assert.equal(note.text, '验收要求 C');

    const history = Array.isArray(note.history) ? note.history : [];
    const edits = history.filter((e: any) => e.kind === 'edited');
    assert.ok(edits.length >= 2, `已交接后两次编辑应各留一条 edited 事件，实际 ${JSON.stringify(history)}`);

    // 前后值成对出现，且带时间（不裁剪：两次修订都在）
    const joined = JSON.stringify(edits);
    assert.match(joined, /验收要求 A/);
    assert.match(joined, /验收要求 B/);
    assert.match(joined, /验收要求 C/);
    for (const event of edits) {
      assert.ok(typeof event.at === 'string' && !Number.isNaN(Date.parse(event.at)), '修订事件缺时间');
    }
  } finally {
    s.close();
  }
});

// ================================================================ R6-LEDGER-02 修复、复核与冻结

test('L02-01/02 open→fixed 不自动 verified；fixed→verified 写入 verifiedAt 并冻结', async () => {
  const s = await startTestServer('ledger-verify-flow');
  try {
    const created = await createNote(s, {text: '状态流程'});
    const fixedRes = await updateNote(s, created, {status: 'fixed'});
    assert.equal(fixedRes.status, 200, fixedRes.body);
    const fixed = json(fixedRes);
    assert.equal(fixed.status, 'fixed');
    assert.equal(fixed.verifiedAt, null, 'fixed 不得自动带 verifiedAt');

    const verifiedRes = await updateNote(s, fixed, {status: 'verified'});
    assert.equal(verifiedRes.status, 200, verifiedRes.body);
    const verified = json(verifiedRes);
    assert.equal(verified.status, 'verified');
    assert.ok(verified.verifiedAt, 'verified 必须写 verifiedAt');
    assert.equal(verified.frameAnchor.absoluteFrame, created.frameAnchor.absoluteFrame, '锚点被改动');
  } finally {
    s.close();
  }
});

test('L02-03 已验证记录再改正文 → 409 FROZEN，feedback.json 字节不变', async () => {
  const s = await startTestServer('ledger-frozen-edit');
  try {
    const verified = await makeVerified(s, {text: '冻结正文'});
    const before = ledgerBytes(s.reviewDir);

    const res = await updateNote(s, verified, {text: '偷偷改文案'});
    assert.equal(res.status, 409, `期望 409，实际 ${res.status} ${res.body}`);
    assert.equal(errorCode(res), 'FROZEN');
    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的写入改动了文件');

    // 终态记录不可删
    const del = await api(s, 'DELETE', `/api/feedback/${verified.id}`);
    assert.equal(del.status, 409, del.body);
    assert.equal(errorCode(del), 'NOT_DELETABLE');
    assert.equal(ledgerBytes(s.reviewDir), before, '删除被拒绝后文件被改动');
  } finally {
    s.close();
  }
});

test('L02-04 已验证记录回退到 open/fixed → 400，文件不变', async () => {
  const s = await startTestServer('ledger-frozen-rollback');
  try {
    const verified = await makeVerified(s);
    const before = ledgerBytes(s.reviewDir);
    for (const status of ['open', 'fixed']) {
      const res = await updateNote(s, verified, {status});
      assert.equal(res.status, 400, `verified→${status} 应为 400，实际 ${res.status} ${res.body}`);
    }
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L02-03b 已验证记录的同值 no-op 允许；改 agentReply 仍 409', async () => {
  const s = await startTestServer('ledger-frozen-noop');
  try {
    const verified = await makeVerified(s, {text: '不变正文'});
    const noop = await updateNote(s, verified, {status: 'verified'});
    assert.equal(noop.status, 200, `同值 no-op 应允许，实际 ${noop.status} ${noop.body}`);

    const before = ledgerBytes(s.reviewDir);
    const reply = await updateNote(s, verified, {agentReply: '终态补一句'});
    assert.equal(reply.status, 409, `终态改 agentReply 应 409，实际 ${reply.status} ${reply.body}`);
    assert.equal(errorCode(reply), 'FROZEN');
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L02-06 fixed→rejected：verifiedAt 为 null，进入历史而非待办', async () => {
  const s = await startTestServer('ledger-reject');
  try {
    const rejected = await makeRejected(s);
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.verifiedAt, null);

    assert.deepEqual(idsOf(await listView(s, 'todo')), []);
    assert.deepEqual(idsOf(await listView(s, 'history')), [rejected.id]);
  } finally {
    s.close();
  }
});

// ================================================================ R6-LEDGER-03 新问题与复发

test('L03-01/04 同一元素、同一帧、同一内容连续建两条：两条独立记录，不自动合并', async () => {
  const s = await startTestServer('ledger-same-element');
  try {
    const fingerprint = elementFingerprint();
    const a = await createNote(s, {text: '同一元素的问题', fingerprint, frameAnchor: anchorAt(10)});
    const b = await createNote(s, {text: '同一元素的问题', fingerprint, frameAnchor: anchorAt(10)});
    assert.notEqual(a.id, b.id, '两条独立问题必须各有 ID');

    const disk = readLedger(s.reviewDir);
    assert.equal(disk.length, 2, '同元素/同帧/同内容不得触发自动覆盖或去重');
    assert.equal(disk.filter((n) => n.status === 'open').length, 2);
    assert.equal(disk[0].supersededBy ?? null, null);
    assert.equal(disk[1].supersededBy ?? null, null);
  } finally {
    s.close();
  }
});

test('L03-02 已验证问题复发：新 ID 关联原 ID，原记录不被改写', async () => {
  const s = await startTestServer('ledger-recurrence');
  try {
    const original = await makeVerified(s, {text: '已修复的问题'});
    const beforeOriginal = JSON.stringify(readLedger(s.reviewDir).find((n) => n.id === original.id));

    const res = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({text: '又复发了', recurrenceOf: original.id}),
    );
    assert.equal(res.status, 200, res.body);
    const recurrence = json(res);
    assert.notEqual(recurrence.id, original.id, '复发必须使用新 ID');
    assert.equal(recurrence.recurrenceOf, original.id);
    assert.equal(recurrence.status, 'open');

    const afterOriginal = JSON.stringify(readLedger(s.reviewDir).find((n) => n.id === original.id));
    assert.equal(afterOriginal, beforeOriginal, '复发不得改写原记录');
  } finally {
    s.close();
  }
});

test('L03-03 复发关联不存在的 ID → 400；关联未验证意见 → 409；均不落盘', async () => {
  const s = await startTestServer('ledger-recurrence-invalid');
  try {
    const open = await createNote(s, {text: '还没验证'});
    const before = ledgerBytes(s.reviewDir);

    const missing = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({text: '悬空关联', recurrenceOf: 'no-such-id'}),
    );
    assert.equal(missing.status, 400, `悬空复发应 400，实际 ${missing.status} ${missing.body}`);

    const notVerified = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({text: '关联未验证', recurrenceOf: open.id}),
    );
    assert.equal(notVerified.status, 409, `关联未验证应 409，实际 ${notVerified.status} ${notVerified.body}`);

    assert.equal(ledgerBytes(s.reviewDir), before, '非法复发请求落盘了');
  } finally {
    s.close();
  }
});

test('L03-05 复发链 A→B→C 可逐跳追溯，无环', async () => {
  const s = await startTestServer('ledger-recurrence-chain');
  try {
    const a = await makeVerified(s, {text: 'A'});
    const b = json(await api(s, 'POST', '/api/feedback', makeInput({text: 'B', recurrenceOf: a.id})));
    const bVerified = json(await updateNote(s, b, {status: 'fixed'}));
    const bDone = json(await updateNote(s, bVerified, {status: 'verified'}));
    const c = json(await api(s, 'POST', '/api/feedback', makeInput({text: 'C', recurrenceOf: bDone.id})));

    const notes = readLedger(s.reviewDir);
    const byId = new Map(notes.map((n) => [n.id, n]));
    assert.equal(byId.get(b.id)!.recurrenceOf, a.id);
    assert.equal(byId.get(c.id)!.recurrenceOf, b.id);

    const seen = new Set<string>();
    let cursor: string | null = c.id;
    while (cursor) {
      assert.ok(!seen.has(cursor), `复发链成环：${cursor}`);
      seen.add(cursor);
      cursor = byId.get(cursor)?.recurrenceOf ?? null;
    }
    assert.ok(seen.has(a.id), '链未追溯到 A');
  } finally {
    s.close();
  }
});

// ================================================================ R6-LEDGER-04 显式替代

test('L04-01/03/09 两条冲突意见并存：创建新意见不自动替代，两条都留在待办', async () => {
  const s = await startTestServer('ledger-no-auto-supersede');
  try {
    const fingerprint = elementFingerprint();
    const a = await createNote(s, {text: '旧意见', fingerprint, frameAnchor: anchorAt(10)});
    const b = await createNote(s, {text: '冲突的新意见', fingerprint, frameAnchor: anchorAt(10)});

    const todo = idsOf(await listView(s, 'todo'));
    assert.deepEqual(todo, [a.id, b.id].sort(), '未显式确认前两条都应是有效待办');

    const disk = readLedger(s.reviewDir);
    for (const note of disk) {
      assert.equal(note.status, 'open');
      assert.equal(note.supersededBy ?? null, null);
      assert.equal(note.supersedes ?? null, null);
    }
  } finally {
    s.close();
  }
});

test('L04-02 显式替代：旧项 superseded + supersededBy，接替方 supersedes，两条都保留', async () => {
  const s = await startTestServer('ledger-supersede-ok');
  try {
    const a = await createNote(s, {text: '被替代'});
    const b = await createNote(s, {text: '接替者'});

    const res = await supersede(s, a.id, b.id);
    assert.equal(res.status, 200, res.body);

    const disk = readLedger(s.reviewDir);
    const oldA = disk.find((n) => n.id === a.id)!;
    const newB = disk.find((n) => n.id === b.id)!;

    assert.equal(oldA.status, 'superseded');
    assert.equal(oldA.supersededBy, b.id);
    assert.equal(oldA.text, '被替代', '替代不得合并或复制正文');
    assert.equal(newB.status, 'open');
    assert.equal(newB.supersedes, a.id);

    assert.deepEqual(idsOf(await listView(s, 'todo')), [b.id], '被替代意见必须退出待办');
    assert.ok(idsOf(await listView(s, 'history')).includes(a.id), '被替代意见必须在历史中可查');
  } finally {
    s.close();
  }
});

test('L04-04 旧项再次被替代 → 409 ALREADY_SUPERSEDED，状态不变', async () => {
  const s = await startTestServer('ledger-supersede-twice');
  try {
    const a = await createNote(s, {text: 'A'});
    const b = await createNote(s, {text: 'B'});
    const c = await createNote(s, {text: 'C'});
    assert.equal((await supersede(s, a.id, b.id)).status, 200);

    const before = ledgerBytes(s.reviewDir);
    const again = await supersede(s, a.id, c.id);
    assert.equal(again.status, 409, again.body);
    assert.equal(errorCode(again), 'ALREADY_SUPERSEDED');
    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的二次替代改动了文件');
  } finally {
    s.close();
  }
});

test('L04-04b 接替方已有不同前任 → 409（冲突码），状态与字节不变', async () => {
  const s = await startTestServer('ledger-supersede-predecessor');
  try {
    const a = await createNote(s, {text: 'A'});
    const b = await createNote(s, {text: 'B'});
    const c = await createNote(s, {text: 'C'});
    assert.equal((await supersede(s, a.id, b.id)).status, 200);

    const before = ledgerBytes(s.reviewDir);
    const conflict = await supersede(s, c.id, b.id);
    assert.equal(conflict.status, 409, conflict.body);
    // 实现设计 §9.3/§14.2：B 已有不同前任属状态冲突，码在
    // PREDECESSOR_CONFLICT / ALREADY_SUPERSEDED 之间（均为 409 语义）。
    assert.ok(
      mentionsCode(conflict, 'PREDECESSOR_CONFLICT') || mentionsCode(conflict, 'ALREADY_SUPERSEDED'),
      `接替方冲突应给出可诊断的 409 码，实际 ${conflict.body}`,
    );
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L04-05 替代链 A←B←C 可追溯，反向替代成环被拒绝', async () => {
  const s = await startTestServer('ledger-supersede-chain');
  try {
    const a = await createNote(s, {text: 'A'});
    const b = await createNote(s, {text: 'B'});
    const c = await createNote(s, {text: 'C'});
    assert.equal((await supersede(s, a.id, b.id)).status, 200);
    assert.equal((await supersede(s, b.id, c.id)).status, 200);

    const disk = readLedger(s.reviewDir);
    const byId = new Map(disk.map((n) => [n.id, n]));
    assert.equal(byId.get(a.id)!.supersededBy, b.id);
    assert.equal(byId.get(b.id)!.supersededBy, c.id);
    assert.equal(byId.get(c.id)!.supersedes, b.id);

    // 链可从头走到尾
    const chain: string[] = [];
    let cursor: string | null = a.id;
    while (cursor) {
      assert.ok(!chain.includes(cursor), `替代链成环：${cursor}`);
      chain.push(cursor);
      cursor = byId.get(cursor)?.supersededBy ?? null;
    }
    assert.deepEqual(chain, [a.id, b.id, c.id]);

    // 反向替代（C 被 A 接替）必须失败：C 是 open，但 A 已是终态
    const cycle = await supersede(s, c.id, a.id);
    assert.ok(cycle.status >= 400 && cycle.status < 500, `成环替代应 4xx，实际 ${cycle.status} ${cycle.body}`);
  } finally {
    s.close();
  }
});

test('L04 替代前置：双方必须 open、同合成、不同 ID', async () => {
  const s = await startTestServer('ledger-supersede-preconditions');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI, OTHER_COMP]);

    const openA = await createNote(s, {text: 'A'});
    const fixedB = await makeFixed(s, {text: 'B 已修'});
    const openC = await createNote(s, {text: 'C'});
    const other = await createNote(s, {
      text: '别的合成',
      compositionId: OTHER_COMP.id,
      frameAnchor: anchorAt(10, OTHER_COMP.id),
    });

    const before = ledgerBytes(s.reviewDir);

    const notOpen = await supersede(s, openA.id, fixedB.id);
    assert.equal(notOpen.status, 409, `接替方非 open 应 409，实际 ${notOpen.status} ${notOpen.body}`);

    const crossComposition = await supersede(s, openC.id, other.id);
    // 实现设计 §14.2：跨合成属于引用不成立 → 400 INVALID_REFERENCE；
    // 只要 4xx 且可诊断即可，不绑定具体码（§9.3 与 §14.2 均只要求「拒绝」）。
    assert.ok(
      crossComposition.status >= 400 && crossComposition.status < 500,
      `跨合成应 4xx，实际 ${crossComposition.status} ${crossComposition.body}`,
    );
    assert.ok(
      mentionsCode(crossComposition, 'INVALID_REFERENCE') ||
        mentionsCode(crossComposition, 'PREDECESSOR_CONFLICT'),
      `跨合成应给出可诊断的错误，实际 ${crossComposition.body}`,
    );

    const sameId = await supersede(s, openA.id, openA.id);
    assert.ok(sameId.status >= 400 && sameId.status < 500, `自我替代应 4xx，实际 ${sameId.status}`);

    const missing = await supersede(s, openA.id, 'no-such-id');
    assert.ok(missing.status >= 400 && missing.status < 500, `不存在的接替方应 4xx，实际 ${missing.status}`);

    assert.equal(ledgerBytes(s.reviewDir), before, '非法替代落盘了');
  } finally {
    s.close();
  }
});

// ================================================================ R6-LEDGER-05 删除与撤回

test('L05-01 新版本创建、未交接、open、未引用 → 可永久删除，JSON 与 MD 同步', async () => {
  const s = await startTestServer('ledger-delete-allowed');
  try {
    const note = await createNote(s, {text: '误建意见'});
    const del = await api(s, 'DELETE', `/api/feedback/${note.id}`);
    assert.equal(del.status, 200, del.body);

    assert.deepEqual(readLedger(s.reviewDir), []);
    assert.doesNotMatch(mdText(s.reviewDir), /误建意见/, 'MD 未同步删除');
  } finally {
    s.close();
  }
});

test('L05-02/03 已交接：删除 409 NOT_DELETABLE；撤回 200 且记录保留、退出待办', async () => {
  const s = await startTestServer('ledger-handoff-withdraw');
  try {
    const note = await createNote(s, {text: '已交接意见'});
    assert.equal((await handoff(s, note.id)).status, 200);

    const del = await api(s, 'DELETE', `/api/feedback/${note.id}`);
    assert.equal(del.status, 409, del.body);
    assert.equal(errorCode(del), 'NOT_DELETABLE');

    const res = await withdraw(s, note.id);
    assert.equal(res.status, 200, res.body);

    const disk = readLedger(s.reviewDir);
    assert.equal(disk.length, 1, '撤回不得删除记录');
    assert.equal(disk[0].id, note.id);
    assert.equal(disk[0].status, 'withdrawn');
    assert.ok(disk[0].withdrawnAt, '撤回缺 withdrawnAt');
    assert.equal(disk[0].verifiedAt, null);

    assert.deepEqual(idsOf(await listView(s, 'todo')), [], '已撤回意见仍在待办');
    assert.ok(idsOf(await listView(s, 'history')).includes(note.id), '已撤回意见不在历史');
  } finally {
    s.close();
  }
});

test('L05-03b 已交接的 fixed 也可撤回；撤回为终态，不可再编辑/删除/交接', async () => {
  const s = await startTestServer('ledger-withdraw-fixed');
  try {
    const note = await createNote(s, {text: '已修待复核'});
    assert.equal((await handoff(s, note.id)).status, 200);
    const fixed = json(await updateNote(s, note, {status: 'fixed'}));
    assert.equal(fixed.status, 'fixed');

    const res = await withdraw(s, note.id);
    assert.equal(res.status, 200, res.body);

    const disk = readLedger(s.reviewDir);
    assert.equal(disk[0].status, 'withdrawn');

    const before = ledgerBytes(s.reviewDir);
    assert.equal((await updateNote(s, disk[0], {text: '改已撤回'})).status, 409, '撤回后仍可编辑');
    assert.equal((await api(s, 'DELETE', `/api/feedback/${note.id}`)).status, 409, '撤回后仍可删除');
    assert.equal((await handoff(s, note.id)).status, 409, '撤回后仍可交接');
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L05-04 可确认未交接的 open 不能撤回（应直接删除）→ 409 NOT_WITHDRAWABLE', async () => {
  const s = await startTestServer('ledger-withdraw-unhanded');
  try {
    const note = await createNote(s, {text: '未交接'});
    const before = ledgerBytes(s.reviewDir);
    const res = await withdraw(s, note.id);
    assert.equal(res.status, 409, res.body);
    // 实现设计 §10 / §14.2：拒绝码在 NOT_DELETABLE / NOT_WITHDRAWABLE 之间，
    // 语义都是「不可撤回，应改用删除」；只要求可诊断且为 409。
    assert.ok(
      mentionsCode(res, 'NOT_WITHDRAWABLE') || mentionsCode(res, 'NOT_DELETABLE'),
      `撤回拒绝应给出可诊断的 409 码，实际 ${res.body}`,
    );
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L05-05/06 已验证、已替代记录不可删除；替代链仍可追溯', async () => {
  const s = await startTestServer('ledger-delete-protected');
  try {
    const verified = await makeVerified(s, {text: '已验证'});
    const a = await createNote(s, {text: 'A'});
    const b = await createNote(s, {text: 'B'});
    assert.equal((await supersede(s, a.id, b.id)).status, 200);

    const before = ledgerBytes(s.reviewDir);
    for (const id of [verified.id, a.id]) {
      const del = await api(s, 'DELETE', `/api/feedback/${id}`);
      assert.equal(del.status, 409, `${id} 应不可删，实际 ${del.status} ${del.body}`);
      assert.equal(errorCode(del), 'NOT_DELETABLE');
    }
    // 接替方 B 是 open、未交接，但被 A.supersededBy 引用 → 也不可删
    const referenced = await api(s, 'DELETE', `/api/feedback/${b.id}`);
    assert.equal(referenced.status, 409, `被引用的接替方应不可删，实际 ${referenced.status} ${referenced.body}`);
    assert.equal(ledgerBytes(s.reviewDir), before);

    const disk = readLedger(s.reviewDir);
    assert.equal(disk.find((n) => n.id === a.id)!.supersededBy, b.id, '替代链被破坏');
  } finally {
    s.close();
  }
});

// ================================================================ R6-LEDGER-06 待办与历史

test('L06-01/02/03 视图筛选：todo 只含 open、review 只含 fixed、history 含四种终态', async () => {
  const s = await startTestServer('ledger-views');
  try {
    const open = await createNote(s, {text: 'open'});
    const fixed = await makeFixed(s, {text: 'fixed'});
    const verified = await makeVerified(s, {text: 'verified'});
    const rejected = await makeRejected(s, {text: 'rejected'});
    const withdrawnNote = await createNote(s, {text: 'withdrawn'});
    assert.equal((await handoff(s, withdrawnNote.id)).status, 200);
    assert.equal((await withdraw(s, withdrawnNote.id)).status, 200);
    const oldA = await createNote(s, {text: 'superseded'});
    const newB = await createNote(s, {text: '接替'});
    assert.equal((await supersede(s, oldA.id, newB.id)).status, 200);

    const expected = expectedViews(s.reviewDir);
    assert.deepEqual(idsOf(await listView(s, 'todo')), expected.todo);
    assert.deepEqual(idsOf(await listView(s, 'review')), expected.review);
    assert.deepEqual(idsOf(await listView(s, 'history')), expected.history);

    assert.deepEqual(expected.todo, [open.id, newB.id].sort());
    assert.deepEqual(expected.review, [fixed.id]);
    assert.deepEqual(
      expected.history,
      [verified.id, rejected.id, withdrawnNote.id, oldA.id].sort(),
    );

    // 默认 GET 兼容全量
    assert.deepEqual(idsOf(await listView(s)), expected.all);
    assert.deepEqual(idsOf(await listView(s, 'all')), expected.all);
  } finally {
    s.close();
  }
});

test('L06 未知 view → 400，不落盘', async () => {
  const s = await startTestServer('ledger-view-invalid');
  try {
    await createNote(s);
    const before = ledgerBytes(s.reviewDir);
    const res = await listView(s, 'bogus');
    assert.equal(res.status, 400, res.body);
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L06-04/05 feedback.md 由 JSON 派生、分区可读、重复渲染字节相同', async () => {
  const s = await startTestServer('ledger-md-partitions');
  try {
    const open = await createNote(s, {text: '待修复的|竖线\n换行'});
    const fixed = await makeFixed(s, {text: '待复核'});
    const verified = await makeVerified(s, {text: '历史'});

    const md = mdText(s.reviewDir);
    assert.match(md, /待修复/);
    assert.match(md, /待复核/);
    assert.match(md, /历史/);
    for (const note of [open, fixed, verified]) {
      assert.ok(md.includes(note.id), `MD 缺记录 ${note.id}`);
    }
    // 特殊字符不破坏结构
    assert.match(md, /待修复的\\\|竖线<br>换行/);

    // 幂等：两次 GET 之间 MD 字节相同
    const first = mdText(s.reviewDir);
    await listView(s);
    assert.equal(mdText(s.reviewDir), first, 'MD 渲染不幂等');

    // MD 不含独立真值：JSON 改回后 MD 跟随（只验派生方向）
    const diskBefore = ledgerBytes(s.reviewDir);
    await listView(s);
    assert.equal(ledgerBytes(s.reviewDir), diskBefore, 'GET 改写了 JSON');
  } finally {
    s.close();
  }
});

test('L06-07 撤回/替代后待办导出不含该条，历史保留状态与关联', async () => {
  const s = await startTestServer('ledger-handoff-md');
  try {
    const open = await createNote(s, {text: '仍然待修复'});
    const withdrawnNote = await createNote(s, {text: '已撤回的不该出现'});
    assert.equal((await handoff(s, withdrawnNote.id)).status, 200);
    assert.equal((await withdraw(s, withdrawnNote.id)).status, 200);

    const res = await api(s, 'GET', '/api/feedback/handoff.md');
    assert.equal(res.status, 200, res.body);
    assert.match(String(res.headers['content-type'] ?? ''), /text\/markdown/);
    assert.match(res.body, /仍然待修复/);
    assert.doesNotMatch(res.body, /已撤回的不该出现/, '已撤回意见出现在待办交接里');
    assert.ok(res.body.includes(open.id), '待办交接缺 open 意见');

    // 读取 handoff.md 不记交接：随后仍可物理删除该 open 意见
    const del = await api(s, 'DELETE', `/api/feedback/${open.id}`);
    assert.equal(del.status, 200, `读取交接文档不应产生交接；删除被拒 ${del.status} ${del.body}`);
  } finally {
    s.close();
  }
});

test('L06 读取列表 / 生成 MD 不记交接（H-02）', async () => {
  const s = await startTestServer('ledger-read-no-handoff');
  try {
    const note = await createNote(s, {text: '只读不交接'});
    await listView(s, 'todo');
    await listView(s, 'all');
    await api(s, 'GET', '/api/feedback/handoff.md');
    fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');

    const disk = readLedger(s.reviewDir);
    assert.equal(disk[0].handoff ?? null, null, '纯读取产生了交接标记');
    const del = await api(s, 'DELETE', `/api/feedback/${note.id}`);
    assert.equal(del.status, 200, del.body);
  } finally {
    s.close();
  }
});

// ================================================================ R6-LEDGER-07 旧反馈兼容

/** 与 v1 完全同构的旧意见（无任何台账字段）。 */
function legacyNote(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'legacy-note-1',
    status: 'open',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    compositionId: MINI.id,
    frameAnchor: anchorAt(10),
    fingerprint: null,
    category: 'other',
    text: '旧意见',
    severity: 'normal',
    agentReply: null,
    verifiedAt: null,
    ...overrides,
  };
}

async function serverWithLegacy(name: string, notes: unknown[]): Promise<{s: TestServer; bytes: string}> {
  const reviewDir = freshReviewDir(name);
  const file = path.join(reviewDir, 'feedback.json');
  fs.writeFileSync(file, `${JSON.stringify(notes, null, 2)}\n`);
  const bytes = fs.readFileSync(file, 'utf8');
  const s = await startTestServer(name, {reviewDir});
  return {s, bytes};
}

test('L07-03 v1 旧意见原样可读：ID/状态/锚点保留，读取不改写文件字节', async () => {
  const {s, bytes} = await serverWithLegacy('ledger-legacy-read', [legacyNote()]);
  try {
    const res = await listView(s);
    assert.equal(res.status, 200, res.body);
    const notes = json(res).notes;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].id, 'legacy-note-1');
    assert.equal(notes[0].status, 'open');
    assert.deepEqual(notes[0].frameAnchor, anchorAt(10));
    assert.equal(ledgerBytes(s.reviewDir), bytes, '读取旧文件时被改写');
  } finally {
    s.close();
  }
});

test('L07-03b 无台账来源的旧 open：删除 409（交接状态未知），撤回 200 且保留记录', async () => {
  const {s} = await serverWithLegacy('ledger-legacy-unknown', [legacyNote()]);
  try {
    const del = await api(s, 'DELETE', '/api/feedback/legacy-note-1');
    assert.equal(del.status, 409, `旧 open 删除应 409，实际 ${del.status} ${del.body}`);
    assert.equal(errorCode(del), 'NOT_DELETABLE');

    const res = await withdraw(s, 'legacy-note-1');
    assert.equal(res.status, 200, `旧 open 应允许撤回取消，实际 ${res.status} ${res.body}`);
    const disk = readLedger(s.reviewDir);
    assert.equal(disk.length, 1, '撤回不得删除旧记录');
    assert.equal(disk[0].status, 'withdrawn');
  } finally {
    s.close();
  }
});

test('L07-03c 旧意见有 agentReply（曾交接）：删除 409', async () => {
  const {s} = await serverWithLegacy('ledger-legacy-reply', [legacyNote({agentReply: '已处理'})]);
  try {
    const before = ledgerBytes(s.reviewDir);
    const del = await api(s, 'DELETE', '/api/feedback/legacy-note-1');
    assert.equal(del.status, 409, del.body);
    assert.equal(errorCode(del), 'NOT_DELETABLE');
    assert.equal(ledgerBytes(s.reviewDir), before);
  } finally {
    s.close();
  }
});

test('L07 旧 open 被普通编辑后仍不可删：不得追加 created「洗白」', async () => {
  const {s} = await serverWithLegacy('ledger-legacy-edit', [legacyNote()]);
  try {
    const res = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({id: 'legacy-note-1', text: '旧意见改过措辞'}),
    );
    assert.equal(res.status, 200, res.body);

    const note = readLedger(s.reviewDir)[0];
    assert.equal(note.text, '旧意见改过措辞');
    const history = Array.isArray(note.history) ? note.history : [];
    assert.equal(
      history.filter((e: any) => e.kind === 'created').length,
      0,
      '普通编辑不得把旧记录变成「台账来源」',
    );
    // 交接状态未知的编辑应留痕
    assert.ok(
      history.some((e: any) => e.kind === 'edited'),
      `旧记录（交接状态未知）编辑应追加 edited，实际 ${JSON.stringify(history)}`,
    );

    const del = await api(s, 'DELETE', '/api/feedback/legacy-note-1');
    assert.equal(del.status, 409, `编辑后旧记录变得可删了：${del.status} ${del.body}`);
  } finally {
    s.close();
  }
});

test('L07 旧 verified 按状态冻结：改正文 409、删除 409', async () => {
  const verified = legacyNote({
    id: 'legacy-verified',
    status: 'verified',
    verifiedAt: '2026-11-30T01:00:00.000Z',
  });
  const {s, bytes} = await serverWithLegacy('ledger-legacy-verified', [verified]);
  try {
    const res = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({id: 'legacy-verified', text: '改冻结记录'}),
    );
    assert.equal(res.status, 409, res.body);
    assert.equal(errorCode(res), 'FROZEN');

    const del = await api(s, 'DELETE', '/api/feedback/legacy-verified');
    assert.equal(del.status, 409, del.body);

    assert.equal(ledgerBytes(s.reviewDir), bytes, '被拒绝的请求改动了旧文件');
  } finally {
    s.close();
  }
});

test('L07-04 v1 之前的异构 schema 仍按 Q3 拒绝启动，原文件字节不变', async () => {
  const reviewDir = freshReviewDir('ledger-legacy-hetero');
  const hetero = [
    {
      id: 'note-mx2py97e-91m6p',
      aspect: '16x9',
      frame: 5084,
      shotId: 'S11',
      act: 4,
      timecode: '02:49.14',
      category: '动效/节奏',
      text: '旧格式',
      createdAt: '2026-11-30T03:39:08.186Z',
      updatedAt: '2026-11-30T03:39:08.512Z',
    },
  ];
  const file = path.join(reviewDir, 'feedback.json');
  fs.writeFileSync(file, JSON.stringify(hetero, null, 2));
  const before = fs.readFileSync(file);

  const {startServer} = await import('../../src/server/index.ts');
  const {resolveProject} = await import('../../src/server/project.ts');
  const {FIXTURE} = await import('./helpers.ts');
  await assert.rejects(
    () => startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}}),
    /--force-reset/,
  );
  assert.ok(before.equals(fs.readFileSync(file)), '拒绝启动时改动了旧文件');
});

test('L07 新版本创建写入服务端 created 事件；普通编辑不重复追加', async () => {
  const s = await startTestServer('ledger-created-event');
  try {
    const created = await createNote(s, {text: '新记录'});
    const first = readLedger(s.reviewDir).find((n) => n.id === created.id)!;
    const history = Array.isArray(first.history) ? first.history : [];
    assert.equal(history.filter((e: any) => e.kind === 'created').length, 1, `新建应有一条 created，实际 ${JSON.stringify(history)}`);

    const edited = json(await updateNote(s, first, {text: '改一次'}));
    const again = readLedger(s.reviewDir).find((n) => n.id === created.id)!;
    const history2 = Array.isArray(again.history) ? again.history : [];
    assert.equal(
      history2.filter((e: any) => e.kind === 'created').length,
      1,
      '普通编辑重复追加了 created',
    );
    assert.equal(again.id, edited.id);
  } finally {
    s.close();
  }
});

// ================================================================ 交接规则（§6）

test('交接：仅 open 可交接；fixed/verified 409；channel 只接受 manual', async () => {
  const s = await startTestServer('ledger-handoff-rules');
  try {
    const open = await createNote(s, {text: 'open'});
    const fixed = await makeFixed(s, {text: 'fixed'});
    const verified = await makeVerified(s, {text: 'verified'});

    assert.equal((await handoff(s, open.id)).status, 200);
    assert.equal((await handoff(s, fixed.id)).status, 409, 'fixed 不应可交接');
    assert.equal((await handoff(s, verified.id)).status, 409, 'verified 不应可交接');

    // 实现设计 §6.1：本批只写 manual；其它 channel 一律 400（值域无效）。
    const copyChannel = await handoff(s, open.id, {channel: 'copy'});
    assert.equal(copyChannel.status, 400, `本批只允许 manual，copy 应 400，实际 ${copyChannel.status} ${copyChannel.body}`);
    const exportChannel = await handoff(s, open.id, {channel: 'export'});
    assert.equal(exportChannel.status, 400, `export 也应 400，实际 ${exportChannel.status}`);

    const missing = await handoff(s, 'no-such-id');
    assert.equal(missing.status, 404, missing.body);
  } finally {
    s.close();
  }
});

test('交接：重复交接 firstAt 不变、lastAt 更新；状态保持 open', async () => {
  const s = await startTestServer('ledger-handoff-monotonic');
  try {
    const note = await createNote(s, {text: '重复交接'});
    assert.equal((await handoff(s, note.id)).status, 200);
    const firstRecord = readLedger(s.reviewDir)[0].handoff;
    assert.equal(firstRecord.channel, 'manual');

    await new Promise((r) => setTimeout(r, 5));
    assert.equal((await handoff(s, note.id)).status, 200);
    const second = readLedger(s.reviewDir)[0];

    assert.equal(second.status, 'open', '交接不得改变状态');
    assert.equal(second.handoff.firstAt, firstRecord.firstAt, 'firstAt 被改写');
    assert.ok(Date.parse(second.handoff.lastAt) >= Date.parse(firstRecord.lastAt));
    assert.ok(second.handoff.revision >= firstRecord.revision);
  } finally {
    s.close();
  }
});

test('H-07 已交接后普通 POST 改锚点 → 409（锚点已锁），文件不变', async () => {
  const s = await startTestServer('ledger-anchor-lock');
  try {
    const note = await createNote(s, {text: '交接后锁锚', fingerprint: elementFingerprint()});
    assert.equal((await handoff(s, note.id)).status, 200);
    const before = ledgerBytes(s.reviewDir);

    const movedFrame = await updateNote(s, note, {
      frameAnchor: anchorAt(30),
      fingerprint: note.fingerprint,
    });
    assert.equal(movedFrame.status, 409, `已交接改帧应 409，实际 ${movedFrame.status} ${movedFrame.body}`);
    // 实现设计 §7.3：码在 ANCHOR_LOCKED / RELOCATE_REQUIRED 之间；语义都是「本版不支持普通编辑改锚」。
    assert.ok(
      mentionsCode(movedFrame, 'ANCHOR_LOCKED') || mentionsCode(movedFrame, 'RELOCATE_REQUIRED'),
      `锚点锁应给出可诊断的 409 码，实际 ${movedFrame.body}`,
    );

    const movedElement = await updateNote(s, note, {
      frameAnchor: note.frameAnchor,
      fingerprint: elementFingerprint({cssPath: 'div:nth-child(1) > p:nth-child(2)', tagName: 'p'}),
    });
    assert.equal(movedElement.status, 409, `已交接改指纹应 409，实际 ${movedElement.status} ${movedElement.body}`);

    // 只改正文仍允许
    const textOnly = await updateNote(s, note, {text: '只改措辞'});
    assert.equal(textOnly.status, 200, textOnly.body);
  } finally {
    s.close();
  }
});

test('H-08 未交接的新意见保留 v1 行为：改指纹成功', async () => {
  const s = await startTestServer('ledger-anchor-unlocked');
  try {
    const note = await createNote(s, {text: '未交接', fingerprint: elementFingerprint()});
    const changed = await updateNote(s, note, {
      fingerprint: elementFingerprint({cssPath: 'div:nth-child(1) > p:nth-child(2)', tagName: 'p'}),
    });
    assert.equal(changed.status, 200, changed.body);
    assert.equal(json(changed).fingerprint.tagName, 'p');
  } finally {
    s.close();
  }
});

// ================================================================ 服务端字段与信任边界（§14.3）

test('客户端注入台账字段 → 400 CLIENT_FORBIDDEN_FIELD，不落盘', async () => {
  const s = await startTestServer('ledger-forbidden-fields');
  try {
    await createNote(s, {text: '基线'});
    const before = ledgerBytes(s.reviewDir);
    const forbidden = {
      revision: 1,
      handoff: {firstAt: '2026-12-01T00:00:00.000Z', lastAt: '2026-12-01T00:00:00.000Z', revision: 0, channel: 'manual'},
      history: [],
      supersededBy: 'x',
      supersedes: 'y',
      withdrawnAt: '2026-12-01T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      verifiedAt: null,
    };
    for (const [field, value] of Object.entries(forbidden)) {
      const res = await api(s, 'POST', '/api/feedback', makeInput({[field]: value}));
      assert.equal(res.status, 400, `注入 ${field} 应 400，实际 ${res.status} ${res.body}`);
      assert.equal(errorCode(res), 'CLIENT_FORBIDDEN_FIELD', `注入 ${field} 的 code 不对：${res.body}`);
    }
    assert.equal(ledgerBytes(s.reviewDir), before, '被拒绝的注入请求落盘了');
  } finally {
    s.close();
  }
});

test('未知落盘字段读回保留，写路径原样带回（版本回退不丢字段）', async () => {
  const note = legacyNote({
    id: 'future-note',
    text: '未来版本写入',
    futureField: {keep: true, nested: ['a', 1]},
  });
  const {s} = await serverWithLegacy('ledger-unknown-fields', [note]);
  try {
    const res = await listView(s);
    assert.equal(res.status, 200, res.body);

    const edited = await api(s, 'POST', '/api/feedback', makeInput({id: 'future-note', text: '改一次'}));
    assert.equal(edited.status, 200, edited.body);

    const disk = readLedger(s.reviewDir).find((n) => n.id === 'future-note')!;
    assert.deepEqual(disk.futureField, {keep: true, nested: ['a', 1]}, '未知字段被丢弃');
  } finally {
    s.close();
  }
});

test('405：台账只读端点拒绝写方法，台账写端点拒绝 GET', async () => {
  const s = await startTestServer('ledger-methods');
  try {
    const note = await createNote(s, {text: '方法检查'});
    assert.equal((await api(s, 'POST', '/api/feedback/handoff.md', {})).status, 405);
    assert.equal((await api(s, 'GET', `/api/feedback/${note.id}/handoff`)).status, 405);
    assert.equal((await api(s, 'GET', `/api/feedback/${note.id}/withdraw`)).status, 405);
    assert.equal((await api(s, 'GET', `/api/feedback/${note.id}/supersede`)).status, 405);
  } finally {
    s.close();
  }
});
