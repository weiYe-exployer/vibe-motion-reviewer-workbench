/** R6 持久化与并发（集成）：CRUD、原子写、MD 同步与自愈、并发、状态机。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startTestServer, api, json, makeInput, MINI} from './helpers.ts';

test('R6-NOTE-01/02 新建返回完整 Note（服务端生成 id/时间戳，status 恒 open）', async () => {
  const s = await startTestServer('note-create');
  try {
    const r = await api(s, 'POST', '/api/feedback', makeInput({status: 'fixed'}));
    assert.equal(r.status, 200);
    const note = json(r);
    for (const key of [
      'id',
      'status',
      'createdAt',
      'updatedAt',
      'compositionId',
      'frameAnchor',
      'fingerprint',
      'category',
      'text',
      'severity',
      'agentReply',
      'verifiedAt',
    ]) {
      assert.ok(key in note, `缺字段 ${key}`);
    }
    assert.equal(note.status, 'open', '新建必须忽略 body 里的 status');
    assert.equal(note.verifiedAt, null);
    assert.equal(note.createdAt, note.updatedAt);
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.equal(onDisk.length, 1);
    assert.equal(onDisk[0].id, note.id);
  } finally {
    s.close();
  }
});

test('R6-NOTE-03 更新保留 createdAt 与原 frameAnchor，只改允许字段', async () => {
  const s = await startTestServer('note-update');
  try {
    const created = json(await api(s, 'POST', '/api/feedback', makeInput({text: 'v1'})));
    const updated = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          id: created.id,
          text: 'v2',
          severity: 'nit',
          category: 'copy',
          frameAnchor: {
            absoluteFrame: 88,
            shotId: MINI.id,
            shotRelativeFrame: 88,
            actId: null,
            actRelativeFrame: null,
          },
        }),
      ),
    );
    assert.equal(updated.createdAt, created.createdAt);
    assert.deepEqual(updated.frameAnchor, created.frameAnchor, '更新不得改写锚点');
    assert.equal(updated.text, 'v2');
    assert.equal(updated.severity, 'nit');
    assert.equal(updated.category, 'copy');
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.equal(onDisk.length, 1);
    assert.equal(onDisk[0].text, 'v2');
  } finally {
    s.close();
  }
});

test('R6-NOTE-04/05/06 DELETE 与列表一致，JSON 合法无半写', async () => {
  const s = await startTestServer('note-delete');
  try {
    const a = json(await api(s, 'POST', '/api/feedback', makeInput({text: 'a'})));
    const b = json(await api(s, 'POST', '/api/feedback', makeInput({text: 'b'})));
    const del = await api(s, 'DELETE', `/api/feedback/${a.id}`);
    assert.equal(del.status, 200);
    assert.deepEqual(json(del), {ok: true, id: a.id});
    const list = json(await api(s, 'GET', '/api/feedback'));
    assert.equal(list.notes.length, 1);
    assert.equal(list.notes[0].id, b.id);
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.deepEqual(onDisk.map((n: any) => n.id), [b.id]);
  } finally {
    s.close();
  }
});

test('HTTP-06 DELETE 不存在的 id → 404，文件不变', async () => {
  const s = await startTestServer('note-delete-404');
  try {
    await api(s, 'POST', '/api/feedback', makeInput());
    const before = fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8');
    const r = await api(s, 'DELETE', '/api/feedback/does-not-exist');
    assert.equal(r.status, 404);
    assert.equal(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'), before);
  } finally {
    s.close();
  }
});

test('R6-NOTE-07 每次写入同时重生成 feedback.md，首行为 JSON 的 sha256 标记', async () => {
  const s = await startTestServer('note-md-sync');
  try {
    const note = json(await api(s, 'POST', '/api/feedback', makeInput({text: '同步检查'})));
    const jsonText = fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8');
    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    const hash = (await import('node:crypto'))
      .createHash('sha256')
      .update(jsonText, 'utf8')
      .digest('hex');
    assert.equal(md.split('\n')[0], `<!-- vibe-review src=${hash} -->`);
    assert.match(md, /同步检查/);
    assert.ok(note.id.length > 0);
  } finally {
    s.close();
  }
});

test('R6 MD 自愈：篡改 feedback.md 后 GET 恢复为与 JSON 一致', async () => {
  const s = await startTestServer('note-md-heal');
  try {
    await api(s, 'POST', '/api/feedback', makeInput({text: '自愈'}));
    const mdPath = path.join(s.reviewDir, 'feedback.md');
    const good = fs.readFileSync(mdPath, 'utf8');

    fs.writeFileSync(mdPath, 'TAMPERED\n');
    await api(s, 'GET', '/api/feedback');
    assert.equal(fs.readFileSync(mdPath, 'utf8'), good, '篡改后未自愈');

    fs.writeFileSync(mdPath, good.split('\n').slice(1).join('\n'));
    await api(s, 'GET', '/api/feedback');
    assert.equal(fs.readFileSync(mdPath, 'utf8'), good, '缺 hash 首行未自愈');
  } finally {
    s.close();
  }
});

test('R6-NOTE-14 10 个并发 POST 全部落盘，JSON 合法无丢失', async () => {
  const s = await startTestServer('note-concurrent');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const results = await Promise.all(
      Array.from({length: 10}, (_, i) =>
        api(s, 'POST', '/api/feedback', makeInput({text: `并发-${i}`})),
      ),
    );
    assert.equal(results.filter((r) => r.status === 200).length, 10);
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.equal(onDisk.length, 10);
    assert.equal(new Set(onDisk.map((n: any) => n.text)).size, 10);
    const list = json(await api(s, 'GET', '/api/feedback'));
    assert.equal(list.notes.length, 10);
  } finally {
    s.close();
  }
});

test('R6-NOTE-10/11 状态机：open→fixed→verified 合法；跳级与回退 400', async () => {
  const s = await startTestServer('note-status');
  try {
    const created = json(await api(s, 'POST', '/api/feedback', makeInput()));
    const toFixed = await api(s, 'POST', '/api/feedback', {...makeInput(), id: created.id, status: 'fixed'});
    assert.equal(toFixed.status, 200);
    assert.equal(json(toFixed).status, 'fixed');

    const skip = await api(s, 'POST', '/api/feedback', {
      ...makeInput(),
      id: created.id,
      status: 'verified',
    });
    // fixed→verified 是合法的；用另一条 open 意见测跳级
    assert.equal(skip.status, 200);

    const second = json(await api(s, 'POST', '/api/feedback', makeInput({text: 'second'})));
    const jump = await api(s, 'POST', '/api/feedback', {
      ...makeInput(),
      id: second.id,
      status: 'verified',
    });
    assert.equal(jump.status, 400, 'open→verified 应被拒绝');

    const back = await api(s, 'POST', '/api/feedback', {
      ...makeInput(),
      id: created.id,
      status: 'open',
    });
    assert.equal(back.status, 400, 'verified→open 应被拒绝');
  } finally {
    s.close();
  }
});

test('R6 历史越界仍可关闭：合成时长缩短后，旧意见仍能改状态', async () => {
  const s = await startTestServer('note-historical');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const created = json(
      await api(
        s,
        'POST',
        '/api/feedback',
        makeInput({
          frameAnchor: {
            absoluteFrame: 80,
            shotId: MINI.id,
            shotRelativeFrame: 80,
            actId: null,
            actRelativeFrame: null,
          },
        }),
      ),
    );
    // 合成时长缩短到 5 帧：80 变成越界
    await api(s, 'PUT', '/api/compositions', [{...MINI, durationInFrames: 5}]);
    const close = await api(s, 'POST', '/api/feedback', {
      ...makeInput(),
      id: created.id,
      status: 'fixed',
    });
    assert.equal(close.status, 200, `历史越界意见应可关闭，实际 ${close.status} ${close.body}`);
    assert.equal(json(close).status, 'fixed');
  } finally {
    s.close();
  }
});

test('R6 新锚定越界 → 400（帧号兜底）', async () => {
  const s = await startTestServer('note-out-of-range');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: MINI.durationInFrames,
          shotId: MINI.id,
          shotRelativeFrame: MINI.durationInFrames,
          actId: null,
          actRelativeFrame: null,
        },
      }),
    );
    assert.equal(r.status, 400);
    assert.match(r.body, /越界/);
  } finally {
    s.close();
  }
});

test('R6-NOTE-17 非法枚举 → 400，文件不被写入非法值', async () => {
  const s = await startTestServer('note-enum');
  try {
    const badCategory = await api(s, 'POST', '/api/feedback', makeInput({category: 'foo'}));
    assert.equal(badCategory.status, 400);
    const badSeverity = await api(s, 'POST', '/api/feedback', makeInput({severity: 'high'}));
    assert.equal(badSeverity.status, 400);
    const notes = json(await api(s, 'GET', '/api/feedback')).notes;
    assert.equal(notes.length, 0);
  } finally {
    s.close();
  }
});

test('R6-NOTE-12 整帧意见（fingerprint:null）落盘并在 md 标注「整帧」', async () => {
  const s = await startTestServer('note-whole-frame');
  try {
    const r = await api(s, 'POST', '/api/feedback', makeInput({fingerprint: null}));
    assert.equal(r.status, 200);
    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    assert.match(md, /- 元素：整帧/);
  } finally {
    s.close();
  }
});

test('R6-NOTE-13 10000 字文本完整保存，JSON 与 md 均不截断', async () => {
  const s = await startTestServer('note-long');
  try {
    const long = '长'.repeat(10000);
    const r = await api(s, 'POST', '/api/feedback', makeInput({text: long}));
    assert.equal(r.status, 200);
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.equal(onDisk[0].text.length, 10000);
    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    assert.ok(md.includes(long));
  } finally {
    s.close();
  }
});

test('R6-NOTE-16 review/ 不存在时自动创建并写入', async () => {
  const s = await startTestServer('note-autocreate');
  try {
    const reviewDir = s.reviewDir;
    fs.rmSync(reviewDir, {recursive: true, force: true});
    // 服务已启动，review 目录被删后写入应重建
    const r = await api(s, 'POST', '/api/feedback', makeInput());
    assert.equal(r.status, 200);
    assert.ok(fs.existsSync(path.join(reviewDir, 'feedback.json')));
    assert.ok(fs.existsSync(path.join(reviewDir, 'feedback.md')));
  } finally {
    s.close();
  }
});
