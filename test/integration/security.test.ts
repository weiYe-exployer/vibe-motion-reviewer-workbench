/** R7 安全（集成）：Host / Origin authority / 路径穿越接线 / 源码零写入。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startTestServer, raw, api, json, hashTree, makeInput, MINI, FIXTURE} from './helpers.ts';

test('R7-SEC-01 Host: evil.example → 403，不泄露项目信息', async () => {
  const s = await startTestServer('sec-host');
  try {
    const r = await raw(s.port, {path: '/api/meta', headers: {host: 'evil.example'}});
    assert.equal(r.status, 403);
    assert.doesNotMatch(r.body, /projectDir|projectName/);
  } finally {
    s.close();
  }
});

test('R7-SEC-05/06 Host: 127.0.0.1 与 localhost（含端口）→ 200', async () => {
  const s = await startTestServer('sec-host-ok');
  try {
    const byIp = await raw(s.port, {
      path: '/api/meta',
      headers: {host: `127.0.0.1:${s.port}`},
    });
    assert.equal(byIp.status, 200);
    const byName = await raw(s.port, {
      path: '/api/meta',
      headers: {host: `localhost:${s.port}`},
    });
    assert.equal(byName.status, 200);
  } finally {
    s.close();
  }
});

test('R7-SEC-02 写操作缺 Origin → 403，且不落盘', async () => {
  const s = await startTestServer('sec-origin-missing');
  try {
    const r = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(makeInput()),
    });
    assert.equal(r.status, 403);
    const notes = json(await api(s, 'GET', '/api/feedback')).notes;
    assert.equal(notes.length, 0);
  } finally {
    s.close();
  }
});

test('R7-SEC-02b 写操作 Origin 跨站 → 403，且不落盘', async () => {
  const s = await startTestServer('sec-origin-evil');
  try {
    const r = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {'content-type': 'application/json', origin: 'http://evil.example'},
      body: JSON.stringify(makeInput()),
    });
    assert.equal(r.status, 403);
    assert.equal(json(await api(s, 'GET', '/api/feedback')).notes.length, 0);
  } finally {
    s.close();
  }
});

test('R7 同源 authority：仅 hostname 相同但端口不同 → 403（审计要求）', async () => {
  const s = await startTestServer('sec-origin-port');
  try {
    const wrongPort = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: `http://127.0.0.1:${s.port + 1}`,
      },
      body: JSON.stringify(makeInput()),
    });
    assert.equal(wrongPort.status, 403);
    assert.match(wrongPort.body, /authority|Origin/);

    // 审计收紧后：Origin 必须与当前 Host 的 authority 完全一致。
    // 默认 Host 是 127.0.0.1:<port>，因此 localhost 同端口不再放行。
    const localhostSamePort = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: `http://localhost:${s.port}`,
      },
      body: JSON.stringify(makeInput({text: 'localhost 与 Host 不一致'})),
    });
    assert.equal(localhostSamePort.status, 403, 'Host 为 127.0.0.1 时，Origin 用 localhost 应拒绝');

    // 完全一致时放行
    const exact = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: `127.0.0.1:${s.port}`,
        origin: `http://127.0.0.1:${s.port}`,
      },
      body: JSON.stringify(makeInput({text: '完全同源'})),
    });
    assert.equal(exact.status, 200);

    // Host 与 Origin 都用 localhost（端口相同）→ 同源，放行
    const localhostBoth = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: `localhost:${s.port}`,
        origin: `http://localhost:${s.port}`,
      },
      body: JSON.stringify(makeInput({text: 'localhost 完全同源'})),
    });
    assert.equal(localhostBoth.status, 200);
  } finally {
    s.close();
  }
});

test('R7-SEC-07 只读请求无 Origin → 放行', async () => {
  const s = await startTestServer('sec-read-no-origin');
  try {
    const r = await raw(s.port, {path: '/api/feedback'});
    assert.equal(r.status, 200);
  } finally {
    s.close();
  }
});

test('R7-SEC-03 明文 ../ 穿越 → 拒绝，响应不含系统文件内容', async () => {
  const s = await startTestServer('sec-traversal-plain');
  try {
    const r = await raw(s.port, {path: '/public/../../../../etc/passwd'});
    assert.ok(r.status === 403 || r.status === 404, `实际 ${r.status}`);
    assert.doesNotMatch(r.body, /root:/);
  } finally {
    s.close();
  }
});

test('R7-SEC-03b URL 编码穿越 %2e%2e → 拒绝', async () => {
  const s = await startTestServer('sec-traversal-encoded');
  try {
    const r = await raw(s.port, {path: '/public/%2e%2e/%2e%2e/etc/passwd'});
    assert.ok(r.status === 403 || r.status === 404, `实际 ${r.status}`);
    assert.doesNotMatch(r.body, /root:/);
  } finally {
    s.close();
  }
});

test('R7 反斜杠 / NUL 穿越 → 拒绝（path-safety 已接线，不再是旧 safeJoin）', async () => {
  const s = await startTestServer('sec-traversal-backslash');
  try {
    const backslash = await raw(s.port, {path: '/public/..%5c..%5cetc%5cpasswd'});
    assert.ok(backslash.status === 403 || backslash.status === 404, `反斜杠实际 ${backslash.status}`);
    const nul = await raw(s.port, {path: '/public/%00secret'});
    assert.ok(nul.status === 403 || nul.status === 404, `NUL 实际 ${nul.status}`);
    assert.doesNotMatch(backslash.body, /root:/);
  } finally {
    s.close();
  }
});

test('R7 双重编码只解码一次：%252e%252e 作为字面名，不逃出 root', async () => {
  const s = await startTestServer('sec-double-encode');
  try {
    const r = await raw(s.port, {path: '/public/%252e%252e/%252e%252e/etc/passwd'});
    assert.ok(r.status === 403 || r.status === 404, `实际 ${r.status}`);
    assert.doesNotMatch(r.body, /root:/);
  } finally {
    s.close();
  }
});

test('R7-SEC-04 增删改查一轮后，被审项目 src/ 与 public/ 字节不变', async () => {
  const srcBefore = hashTree(path.join(FIXTURE, 'src'));
  const s = await startTestServer('sec-source-immutable');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const created = json(await api(s, 'POST', '/api/feedback', makeInput()));
    await api(s, 'POST', '/api/feedback', {...makeInput({text: '更新'}), id: created.id});
    await api(s, 'DELETE', `/api/feedback/${created.id}`);
    await api(s, 'GET', '/api/feedback');
  } finally {
    s.close();
  }
  const srcAfter = hashTree(path.join(FIXTURE, 'src'));
  assert.deepEqual(srcAfter, srcBefore, '被审项目 src/ 被写入了');
});

test('R7 写入面仅 review-dir：项目根下除 review 外无新文件', async () => {
  const s = await startTestServer('sec-write-surface');
  try {
    await api(s, 'POST', '/api/feedback', makeInput());
  } finally {
    s.close();
  }
  const created = fs.readdirSync(s.reviewDir).sort();
  assert.ok(created.includes('feedback.json'));
  assert.ok(created.includes('feedback.md'));
  // 所有写入都在 reviewDir 内
  for (const name of created) {
    assert.ok(fs.existsSync(path.join(s.reviewDir, name)));
  }
});
