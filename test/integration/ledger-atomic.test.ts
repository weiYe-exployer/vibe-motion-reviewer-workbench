/** 台账写入的原子性（R6-LEDGER-07 / §9.3 / §15）。
 *
 * 核心断言：显式替代必须在**一次**原子提交里改两条记录；任何写盘失败时
 * `feedback.json` 字节不变、无残留临时文件、进程仍可用。
 *
 * 注入方式：临时替换 `fs.renameSync`（提交点）抛错。`feedback-store` 以
 * `fs.renameSync(...)` 属性调用，替换在调用时生效；用后立刻还原。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {api, startTestServer} from './helpers.ts';
import {
  createNote,
  feedbackJsonPath,
  handoff,
  ledgerBytes,
  leftoverTemps,
  readLedger,
  supersede,
  withdraw,
} from './ledger-helpers.ts';

type Restore = () => void;

/** 让下一次（或接下来 count 次）rename 失败。 */
function failRenames(count = 1): Restore {
  const original = fs.renameSync;
  let remaining = count;
  const patched = ((...args: Parameters<typeof fs.renameSync>) => {
    if (remaining > 0) {
      remaining -= 1;
      const err = new Error('注入的写盘失败') as NodeJS.ErrnoException;
      err.code = 'EIO';
      throw err;
    }
    return original(...args);
  }) as typeof fs.renameSync;
  fs.renameSync = patched;
  return () => {
    fs.renameSync = original;
  };
}

test('L04-06 替代写盘失败：A、B 状态全不变，JSON 字节不变，无残留临时文件', async () => {
  const s = await startTestServer('ledger-atomic-supersede');
  try {
    const a = await createNote(s, {text: 'A'});
    const b = await createNote(s, {text: 'B'});
    const before = ledgerBytes(s.reviewDir);

    const restore = failRenames(1);
    let status: number;
    try {
      const res = await supersede(s, a.id, b.id);
      status = res.status;
    } finally {
      restore();
    }
    assert.ok(status >= 500 || status === 409, `写盘失败应报错而不是成功，实际 ${status}`);
    assert.equal(ledgerBytes(s.reviewDir), before, '写盘失败后 JSON 被改动（出现半替代）');

    const disk = readLedger(s.reviewDir);
    assert.equal(disk.find((n) => n.id === a.id)!.status, 'open');
    assert.equal(disk.find((n) => n.id === b.id)!.status, 'open');
    assert.equal(disk.find((n) => n.id === a.id)!.supersededBy ?? null, null);
    assert.equal(disk.find((n) => n.id === b.id)!.supersedes ?? null, null);
    assert.deepEqual(leftoverTemps(s.reviewDir), [], '写失败后残留了临时文件');
  } finally {
    s.close();
  }
});

test('L07-02 替代失败后服务仍可用：随后一次替代成功，两条记录一次落盘', async () => {
  const s = await startTestServer('ledger-atomic-recover');
  try {
    const a = await createNote(s, {text: 'A'});
    const b = await createNote(s, {text: 'B'});

    const restore = failRenames(1);
    try {
      await supersede(s, a.id, b.id);
    } finally {
      restore();
    }

    const ok = await supersede(s, a.id, b.id);
    assert.equal(ok.status, 200, `恢复后替代应成功，实际 ${ok.status} ${ok.body}`);

    const disk = readLedger(s.reviewDir);
    assert.equal(disk.find((n) => n.id === a.id)!.status, 'superseded');
    assert.equal(disk.find((n) => n.id === b.id)!.supersedes, a.id);
    assert.equal(disk.length, 2, '替代不得增删记录');
  } finally {
    s.close();
  }
});

test('交接写盘失败：不写 handoff，记录仍可删除（未被误标为已交接）', async () => {
  const s = await startTestServer('ledger-atomic-handoff');
  try {
    const note = await createNote(s, {text: '交接失败'});
    const before = ledgerBytes(s.reviewDir);

    const restore = failRenames(1);
    let status: number;
    try {
      status = (await handoff(s, note.id)).status;
    } finally {
      restore();
    }
    assert.ok(status >= 500, `写盘失败应报错，实际 ${status}`);
    assert.equal(ledgerBytes(s.reviewDir), before);
    assert.equal(readLedger(s.reviewDir)[0].handoff ?? null, null);

    // 没有落盘 = 未交接，仍可删除
    const del = await api(s, 'DELETE', `/api/feedback/${note.id}`);
    assert.equal(del.status, 200, `交接未落盘却阻止了删除：${del.status} ${del.body}`);
  } finally {
    s.close();
  }
});

test('撤回写盘失败：状态保持 open，仍可重试', async () => {
  const s = await startTestServer('ledger-atomic-withdraw');
  try {
    const note = await createNote(s, {text: '撤回失败'});
    assert.equal((await handoff(s, note.id)).status, 200);
    const before = ledgerBytes(s.reviewDir);

    const restore = failRenames(1);
    let status: number;
    try {
      status = (await withdraw(s, note.id)).status;
    } finally {
      restore();
    }
    assert.ok(status >= 500, `写盘失败应报错，实际 ${status}`);
    assert.equal(ledgerBytes(s.reviewDir), before);
    assert.equal(readLedger(s.reviewDir)[0].status, 'open');

    assert.equal((await withdraw(s, note.id)).status, 200, '恢复后撤回应成功');
  } finally {
    s.close();
  }
});

test('并发：多条编辑 + 一次替代全部落盘，JSON 合法，替代关系完整', async () => {
  const s = await startTestServer('ledger-atomic-concurrent');
  try {
    const target = await createNote(s, {text: '被替代'});
    const successor = await createNote(s, {text: '接替者'});
    const editors = await Promise.all(
      Array.from({length: 8}, (_, i) => createNote(s, {text: `并发-${i}`})),
    );

    const results = await Promise.all([
      supersede(s, target.id, successor.id),
      ...editors.map((note, i) =>
        api(s, 'POST', '/api/feedback', {
          id: note.id,
          compositionId: note.compositionId,
          frameAnchor: note.frameAnchor,
          fingerprint: note.fingerprint,
          category: note.category,
          text: `并发改-${i}`,
          severity: note.severity,
        }),
      ),
    ]);
    assert.ok(results.every((r) => r.status === 200), results.map((r) => `${r.status}:${r.body}`).join('\n'));

    const raw = fs.readFileSync(feedbackJsonPath(s.reviewDir), 'utf8');
    const disk = JSON.parse(raw) as any[];
    assert.equal(disk.length, editors.length + 2);

    const a = disk.find((n) => n.id === target.id)!;
    const b = disk.find((n) => n.id === successor.id)!;
    assert.equal(a.status, 'superseded', '并发下替代关系丢失');
    assert.equal(a.supersededBy, successor.id);
    assert.equal(b.supersedes, target.id);
    for (let i = 0; i < editors.length; i++) {
      assert.ok(disk.some((n) => n.text === `并发改-${i}`), `并发编辑 ${i} 丢失`);
    }
  } finally {
    s.close();
  }
});

test('替代不改变双方交接状态：已交接的旧项保留 handoff，但退出待办', async () => {
  const s = await startTestServer('ledger-supersede-keeps-handoff');
  try {
    const a = await createNote(s, {text: '已交接旧项'});
    assert.equal((await handoff(s, a.id)).status, 200);
    const b = await createNote(s, {text: '新项'});

    const res = await supersede(s, a.id, b.id);
    assert.equal(res.status, 200, res.body);

    const disk = readLedger(s.reviewDir);
    const oldA = disk.find((n) => n.id === a.id)!;
    assert.ok(oldA.handoff, '替代清除了 handoff');
    assert.equal(oldA.status, 'superseded');

    const todo = await api(s, 'GET', '/api/feedback?view=todo');
    const ids = JSON.parse(todo.body).notes.map((n: any) => n.id);
    assert.deepEqual(ids, [b.id]);
  } finally {
    s.close();
  }
});
