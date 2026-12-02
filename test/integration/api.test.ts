/** §9 HTTP 契约（集成）：端点形状、方法、错误码。
 *
 * v0.4.0（R11-SEQ-05）：时间轴分桶 / 绑定 fps 不一致 / 未知合成三例随
 * `timeline.json` 退役而删除；新增 §6.3 的锚点写入口径用例
 * （原生锚点、actId 混写、旧锚点、相对帧越界）。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  startTestServer,
  raw,
  api,
  json,
  makeInput,
  makeNativeAnchor,
  freshReviewDir,
  MINI,
} from './helpers.ts';

test('HTTP-07 GET /api/health → 200，只含 {ok:true}（timeline 字段已退役，裁决 U7）', async () => {
  const s = await startTestServer('http-health');
  try {
    const r = await api(s, 'GET', '/api/health');
    assert.equal(r.status, 200);
    const body = json(r);
    assert.equal(body.ok, true);
    assert.equal('timeline' in body, false, `health 仍返回 timeline：${JSON.stringify(body)}`);
  } finally {
    s.close();
  }
});

test('HTTP-01 GET /api/meta 字段齐全，且不再含 5 个 timeline 键（裁决 U7）', async () => {
  const s = await startTestServer('http-meta');
  try {
    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(typeof meta.projectName, 'string');
    assert.ok(path.isAbsolute(meta.projectDir));
    assert.ok(Array.isArray(meta.compositions));
    assert.equal(typeof meta.defaultCompositionId, 'string');
    for (const key of ['timelines', 'timelineSource', 'timelineErrors', 'timelineBinding']) {
      assert.equal(key in meta, false, `meta 仍返回 ${key}：${JSON.stringify(Object.keys(meta))}`);
    }
    assert.ok(Array.isArray(meta.warnings), 'warnings 保留（仅剩运行时项）');
  } finally {
    s.close();
  }
});

test('HTTP-02 无意见时 GET /api/feedback → {notes: []}', async () => {
  const s = await startTestServer('http-feedback-empty');
  try {
    const r = await api(s, 'GET', '/api/feedback');
    assert.equal(r.status, 200);
    assert.deepEqual(json(r), {notes: []});
  } finally {
    s.close();
  }
});

test('PUT /api/compositions 注册合成 → meta 回显，defaultCompositionId 选中', async () => {
  const s = await startTestServer('http-compositions');
  try {
    const put = await api(s, 'PUT', '/api/compositions', [MINI]);
    assert.equal(put.status, 200);
    const body = json(put);
    assert.equal(body.ok, true);
    assert.equal('timelines' in body, false, 'PUT 响应不再回显 timelines');

    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(meta.compositions.length, 1);
    assert.equal(meta.compositions[0].id, MINI.id);
    assert.equal(meta.defaultCompositionId, MINI.id);
  } finally {
    s.close();
  }
});

test('PUT /api/compositions body 非数组 → 400；数组元素非法 → 400', async () => {
  const s = await startTestServer('http-compositions-bad');
  try {
    assert.equal((await api(s, 'PUT', '/api/compositions', {a: 1})).status, 400);
    assert.equal((await api(s, 'PUT', '/api/compositions', [{id: 'x'}])).status, 400);
    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(meta.compositions.length, 0, '非法请求不得改写合成列表');
  } finally {
    s.close();
  }
});

test('PUT /api/compositions 用错方法（GET/POST）→ 405', async () => {
  const s = await startTestServer('http-compositions-method');
  try {
    assert.equal((await api(s, 'GET', '/api/compositions')).status, 405);
    assert.equal((await api(s, 'POST', '/api/compositions', [])).status, 405);
  } finally {
    s.close();
  }
});

test('HTTP-03 POST 合法 body → 200 + 落盘后 Note', async () => {
  const s = await startTestServer('http-post');
  try {
    const r = await api(s, 'POST', '/api/feedback', makeInput());
    assert.equal(r.status, 200);
    const note = json(r);
    assert.ok(note.id);
    assert.ok(note.createdAt);
    assert.ok(note.updatedAt);
  } finally {
    s.close();
  }
});

test('HTTP-04 POST 非法 JSON → 4xx，文件不变', async () => {
  const s = await startTestServer('http-post-badjson');
  try {
    const before = fs.existsSync(path.join(s.reviewDir, 'feedback.json'))
      ? fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8')
      : null;
    const r = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {'content-type': 'application/json', origin: s.origin},
      body: '{not json',
    });
    assert.ok(r.status >= 400 && r.status < 500, `实际 ${r.status}`);
    const after = fs.existsSync(path.join(s.reviewDir, 'feedback.json'))
      ? fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8')
      : null;
    assert.equal(after, before);
  } finally {
    s.close();
  }
});

test('HTTP-05 POST 缺 text → 4xx + 可读校验错误（issues 指向 text）', async () => {
  const s = await startTestServer('http-post-notext');
  try {
    const body: any = makeInput();
    delete body.text;
    const r = await api(s, 'POST', '/api/feedback', body);
    assert.ok(r.status >= 400 && r.status < 500);
    const parsed = json(r);
    assert.ok(Array.isArray(parsed.issues));
    assert.ok(parsed.issues.some((i: any) => i.path === 'text'));
  } finally {
    s.close();
  }
});

test('HTTP-08 POST 携带未知字段 → 忽略，不破坏 Note 结构', async () => {
  const s = await startTestServer('http-post-unknown');
  try {
    const r = await api(s, 'POST', '/api/feedback', {...makeInput(), hacker: 'x', foo: 1});
    assert.equal(r.status, 200);
    const note = json(r);
    assert.equal(note.hacker, undefined);
    assert.equal(note.foo, undefined);
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.equal(onDisk[0].hacker, undefined);
  } finally {
    s.close();
  }
});

test('HTTP 未实现的端点（/api/timeline、/mcp、/sse）→ 404（无独立 timeline 端点）', async () => {
  const s = await startTestServer('http-unknown-endpoints');
  try {
    for (const p of ['/api/timeline', '/mcp', '/sse', '/api/allow-shared']) {
      const r = await api(s, 'GET', p);
      assert.equal(r.status, 404, `${p} 实际 ${r.status}`);
    }
  } finally {
    s.close();
  }
});

test('HTTP 不支持的方法：/api/feedback 的 PUT、/api/compositions 的 DELETE → 405', async () => {
  const s = await startTestServer('http-method');
  try {
    assert.equal((await api(s, 'PUT', '/api/feedback', {})).status, 405);
    assert.equal((await api(s, 'DELETE', '/api/compositions')).status, 405);
  } finally {
    s.close();
  }
});

test('HTTP-REGRESSION 只读端点应拒绝非 GET：/api/health 的 POST、/api/meta 的 PATCH', async () => {
  const s = await startTestServer('http-method-readonly');
  try {
    const health = await api(s, 'POST', '/api/health', {});
    assert.equal(health.status, 405, `/api/health 接受 POST（实际 ${health.status}），契约只定义 GET`);
    const meta = await api(s, 'PATCH', '/api/meta', {});
    assert.equal(meta.status, 405, `/api/meta 接受 PATCH（实际 ${meta.status}），契约只定义 GET`);
  } finally {
    s.close();
  }
});

test('HTTP-09 请求体过大 → 413（契约要求；当前实测客户端拿到 EPIPE）', async () => {
  const s = await startTestServer('http-413');
  try {
    const big = JSON.stringify({text: 'x'.repeat(2 * 1024 * 1024)});
    const outcome = await new Promise<{status?: number; clientError?: string}>((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: s.port,
          path: '/api/feedback',
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: s.origin,
            'content-length': Buffer.byteLength(big),
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve({status: res.statusCode ?? 0}));
        },
      );
      req.on('error', (e: NodeJS.ErrnoException) => resolve({clientError: e.code}));
      req.write(Buffer.from(big));
      setTimeout(() => req.end(), 1000);
    });

    assert.equal(
      outcome.status,
      413,
      `契约要求返回 413；实际 ${JSON.stringify(outcome)}（客户端错误说明服务在发送响应前 destroy 了 socket）`,
    );
    // 大请求不得落盘
    const file = path.join(s.reviewDir, 'feedback.json');
    const notes = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : [];
    assert.equal(notes.length, 0);
  } finally {
    s.close();
  }
});


// ---------------------------------------------------------------- §6.3 新锚点写入口径（R11-SEQ-04/05）

/** 注册 Mini-16x9（90 帧）后再发新建意见请求。 */
async function registerMini(s: Awaited<ReturnType<typeof startTestServer>>): Promise<void> {
  const put = await api(s, 'PUT', '/api/compositions', [MINI]);
  assert.equal(put.status, 200, put.body);
}

test('S-I01 原生锚点（seq: 前缀 + actId=null）创建成功并原样落盘', async () => {
  const s = await startTestServer('native-anchor-ok');
  try {
    await registerMini(s);
    const input = makeInput({frameAnchor: makeNativeAnchor(10, 'Act1#0/Scene#0')});
    const r = await api(s, 'POST', '/api/feedback', input);
    assert.equal(r.status, 200, r.body);
    const note = json(r);
    assert.deepEqual(note.frameAnchor, makeNativeAnchor(10, 'Act1#0/Scene#0'));
    const onDisk = JSON.parse(fs.readFileSync(path.join(s.reviewDir, 'feedback.json'), 'utf8'));
    assert.deepEqual(onDisk[0].frameAnchor, makeNativeAnchor(10, 'Act1#0/Scene#0'));
  } finally {
    s.close();
  }
});

test('S-I02 原生锚点带 actId → 400，文案点出 actId（防止新旧语义混写）', async () => {
  const s = await startTestServer('native-anchor-actid');
  try {
    await registerMini(s);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {...makeNativeAnchor(10, 'Act1#0'), actId: 1, actRelativeFrame: 10},
      }),
    );
    assert.equal(r.status, 400, `期望 400，实际 ${r.status}：${r.body}`);
    assert.match(String(json(r).error), /actId/);
  } finally {
    s.close();
  }
});

test('S-I03 旧锚点（非 seq: 前缀）照常创建：不校验镜头是否存在', async () => {
  const s = await startTestServer('legacy-anchor-ok');
  try {
    await registerMini(s);
    const anchor = {
      absoluteFrame: 10,
      shotId: 'S11',
      shotRelativeFrame: 10,
      actId: 4,
      actRelativeFrame: 10,
    };
    const r = await api(s, 'POST', '/api/feedback', makeInput({frameAnchor: anchor}));
    assert.equal(r.status, 200, `旧锚点应照常创建：${r.status} ${r.body}`);
    assert.deepEqual(json(r).frameAnchor, anchor);
  } finally {
    s.close();
  }
});

test('S-I04 shotRelativeFrame > absoluteFrame → 400（absFrom ≥ 0 的必要条件）', async () => {
  const s = await startTestServer('relative-gt-absolute');
  try {
    await registerMini(s);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {...makeNativeAnchor(10, 'Act1#0'), shotRelativeFrame: 11},
      }),
    );
    assert.equal(r.status, 400, `期望 400，实际 ${r.status}：${r.body}`);
    assert.match(String(json(r).error), /相对帧/);
  } finally {
    s.close();
  }
});

test('S-I05 shotId 超过 200 字符 → 400', async () => {
  const s = await startTestServer('shotid-too-long');
  try {
    await registerMini(s);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({frameAnchor: makeNativeAnchor(10, `seq:${'k'.repeat(200)}`)}),
    );
    assert.equal(r.status, 400, `期望 400，实际 ${r.status}：${r.body}`);
    assert.match(String(json(r).error), /200/);
  } finally {
    s.close();
  }
});

test('S-I06 合成级哨兵锚（shotId === compositionId）仍可创建', async () => {
  const s = await startTestServer('composition-anchor-ok');
  try {
    await registerMini(s);
    const anchor = {
      absoluteFrame: 42,
      shotId: MINI.id,
      shotRelativeFrame: 42,
      actId: null,
      actRelativeFrame: null,
    };
    const r = await api(s, 'POST', '/api/feedback', makeInput({frameAnchor: anchor}));
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(json(r).frameAnchor, anchor);
  } finally {
    s.close();
  }
});

test('S-I07 review 目录里的 timeline.json 不被读取：非法内容也照常启动与写入', async () => {
  const reviewDir = freshReviewDir('ignored-timeline');
  fs.writeFileSync(path.join(reviewDir, 'timeline.json'), '{ this is not json');
  const s = await startTestServer('ignored-timeline', {reviewDir});
  try {
    const health = await api(s, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(json(health).ok, true);
    await registerMini(s);
    const r = await api(s, 'POST', '/api/feedback', makeInput());
    assert.equal(r.status, 200, `timeline.json 非法不应影响写入：${r.status} ${r.body}`);
    assert.equal(
      fs.readFileSync(path.join(reviewDir, 'timeline.json'), 'utf8'),
      '{ this is not json',
      'timeline.json 不得被改写',
    );
  } finally {
    s.close();
  }
});
