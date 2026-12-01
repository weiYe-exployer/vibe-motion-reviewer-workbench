/** §9 HTTP 契约（集成）：端点形状、方法、错误码、时间轴暴露面。 */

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
  MINI,
} from './helpers.ts';

test('HTTP-07 GET /api/health → 200，含 timeline 结构/绑定状态', async () => {
  const s = await startTestServer('http-health');
  try {
    const r = await api(s, 'GET', '/api/health');
    assert.equal(r.status, 200);
    const body = json(r);
    assert.equal(body.ok, true);
    assert.equal(body.timeline.structural, 'ok');
    assert.ok(['pending', 'ok', 'partial', 'error'].includes(body.timeline.binding));
  } finally {
    s.close();
  }
});

test('HTTP-01 GET /api/meta 字段齐全（含 timelines/timelineSource/timelineErrors/warnings/timelineBinding）', async () => {
  const s = await startTestServer('http-meta');
  try {
    const meta = json(await api(s, 'GET', '/api/meta'));
    assert.equal(typeof meta.projectName, 'string');
    assert.ok(path.isAbsolute(meta.projectDir));
    assert.ok(Array.isArray(meta.compositions));
    assert.equal(typeof meta.defaultCompositionId, 'string');
    assert.equal(typeof meta.timelines, 'object');
    assert.equal(typeof meta.timelineSource, 'object');
    assert.equal(typeof meta.timelineErrors, 'object');
    assert.ok(Array.isArray(meta.warnings));
    assert.ok(['pending', 'ok', 'partial', 'error'].includes(meta.timelineBinding));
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
    assert.equal(typeof body.timelines, 'object');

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

test('时间轴分桶：文件存在时启动 binding=pending，PUT 后变 ok，md 分组含合成 ID', async () => {
  const timeline = {
    version: 1,
    compositions: {
      'Mini-16x9': {
        version: 1,
        fps: 30,
        acts: [],
        shots: [{shotId: 'S1', start: 0, durationInFrames: 50, actId: null}],
      },
    },
  };
  const s = await startTestServer('http-timeline', {timeline});
  try {
    const health0 = json(await api(s, 'GET', '/api/health'));
    assert.equal(health0.timeline.binding, 'pending', '收到合成元数据前应为 pending');

    const meta0 = json(await api(s, 'GET', '/api/meta'));
    assert.equal(meta0.timelineBinding, 'pending');
    assert.equal(meta0.timelineSource['Mini-16x9'], 'file');

    const put = json(await api(s, 'PUT', '/api/compositions', [MINI]));
    assert.equal(put.timelineBinding, 'ok');
    assert.equal(put.timelines['Mini-16x9'].shots[0].shotId, 'S1');

    const health1 = json(await api(s, 'GET', '/api/health'));
    assert.equal(health1.timeline.binding, 'ok');

    await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: 10,
          shotId: 'S1',
          shotRelativeFrame: 10,
          actId: null,
          actRelativeFrame: null,
        },
      }),
    );
    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    assert.match(md, /^## Mini-16x9 · S1 · 1 条$/m);
  } finally {
    s.close();
  }
});

test('时间轴绑定：桶内 fps 与合成不一致 → timelineSource=invalid + errors', async () => {
  const timeline = {
    version: 1,
    compositions: {
      'Mini-16x9': {
        version: 1,
        fps: 60,
        acts: [],
        shots: [{shotId: 'S1', start: 0, durationInFrames: 50, actId: null}],
      },
    },
  };
  const s = await startTestServer('http-timeline-fps', {timeline});
  try {
    const put = json(await api(s, 'PUT', '/api/compositions', [MINI]));
    assert.equal(put.timelineSource['Mini-16x9'], 'invalid');
    assert.ok(put.timelineErrors['Mini-16x9'].length > 0);
    assert.ok(['partial', 'error'].includes(put.timelineBinding));
  } finally {
    s.close();
  }
});

test('时间轴绑定：表里出现项目不存在的合成 → unknown-composition warning', async () => {
  const timeline = {
    version: 1,
    compositions: {
      ghost: {
        version: 1,
        fps: 30,
        acts: [],
        shots: [{shotId: 'S1', start: 0, durationInFrames: 10, actId: null}],
      },
    },
  };
  const s = await startTestServer('http-timeline-unknown', {timeline});
  try {
    const put = json(await api(s, 'PUT', '/api/compositions', [MINI]));
    assert.ok(put.warnings.some((w: any) => w.code === 'unknown-composition' && w.compositionId === 'ghost'));
    assert.equal(put.timelineSource['Mini-16x9'], 'none');
  } finally {
    s.close();
  }
});
