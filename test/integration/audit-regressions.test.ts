/** 审计复现目标（总指挥 2026-11-30）：MD 正文篡改自愈、新锚点校验口径、
 *  同源需匹配当前 Host/Origin。
 *
 * v0.4.0（R11-SEQ-05）：AUDIT-B「时间轴变化触发投影更新」随 `timeline.json` 退役删除；
 * C 段按 §6.3 重写为「旧锚点不校验镜头、原生锚点 actId 必须为 null、帧范围仍校验」。
 *
 * 这些用例按「应有行为」写；当前实现未满足的会在报告中如实记为失败，等开发修复后复测。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {startTestServer, api, raw, json, makeInput, MINI} from './helpers.ts';

function mdPathOf(reviewDir: string): string {
  return path.join(reviewDir, 'feedback.md');
}

// ---------------------------------------------------------------- A. MD 正文篡改（hash 首行保留）

test('AUDIT-A MD 仅正文被改、原 hash 首行保留时，GET 应恢复为 JSON 投影', async () => {
  const s = await startTestServer('audit-md-body');
  try {
    await api(s, 'POST', '/api/feedback', makeInput({text: '原始正文'}));
    const mdPath = mdPathOf(s.reviewDir);
    const good = fs.readFileSync(mdPath, 'utf8');

    // 保留首行（含 hash），只篡改正文
    const tampered = good.replace('原始正文', '被篡改');
    assert.notEqual(tampered, good, '篡改未生效，用例前提不成立');
    fs.writeFileSync(mdPath, tampered);

    await api(s, 'GET', '/api/feedback');

    const after = fs.readFileSync(mdPath, 'utf8');
    assert.equal(after, good, `正文篡改未被自愈；当前 md 仍含「被篡改」=${after.includes('被篡改')}`);
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- C. 新锚点校验口径（§6.3）

test('AUDIT-C1 旧锚点：镜头名不在任何表里也照常创建（时间轴已退役）', async () => {
  const s = await startTestServer('audit-legacy-anchor');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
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
    assert.equal(r.status, 200, `旧锚点不得因「镜头不在表里」被拒：${r.status} ${r.body}`);
  } finally {
    s.close();
  }
});

test('AUDIT-C2 原生锚点：actId 非 null → 400（新旧语义混写）', async () => {
  const s = await startTestServer('audit-native-actid');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: 10,
          shotId: 'seq:Act1#0',
          shotRelativeFrame: 10,
          actId: 1,
          actRelativeFrame: 10,
        },
      }),
    );
    assert.equal(r.status, 400, `实际 ${r.status} ${r.body.slice(0, 160)}`);
    assert.match(String(json(r).error), /actId/);
  } finally {
    s.close();
  }
});

test('AUDIT-C3 原生锚点：actRelativeFrame 非 null → 400', async () => {
  const s = await startTestServer('audit-native-actrel');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: 10,
          shotId: 'seq:Act1#0',
          shotRelativeFrame: 10,
          actId: null,
          actRelativeFrame: 10,
        },
      }),
    );
    assert.equal(r.status, 400, `实际 ${r.status} ${r.body.slice(0, 160)}`);
    assert.match(String(json(r).error), /actRelativeFrame/);
  } finally {
    s.close();
  }
});

test('AUDIT-C4 帧范围仍校验：absoluteFrame ≥ durationInFrames → 400', async () => {
  const s = await startTestServer('audit-frame-range');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({frameAnchor: {absoluteFrame: MINI.durationInFrames, shotId: MINI.id, shotRelativeFrame: 0, actId: null, actRelativeFrame: null}}),
    );
    assert.equal(r.status, 400, `实际 ${r.status} ${r.body.slice(0, 160)}`);
    assert.match(String(json(r).error), /越界/);
  } finally {
    s.close();
  }
});

test('AUDIT-C5 合法原生锚点被接受（防过严）', async () => {
  const s = await startTestServer('audit-native-ok');
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: 10,
          shotId: 'seq:Act1#0',
          shotRelativeFrame: 10,
          actId: null,
          actRelativeFrame: null,
        },
      }),
    );
    assert.equal(r.status, 200, `合法原生锚点应接受：${r.status} ${r.body.slice(0, 160)}`);
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- D. 同源需匹配当前 Host/Origin

test('AUDIT-D1 Host=localhost 但 Origin=127.0.0.1（同端口）→ 应拒绝', async () => {
  const s = await startTestServer('audit-host-origin-1');
  try {
    const r = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: `localhost:${s.port}`,
        origin: `http://127.0.0.1:${s.port}`,
      },
      body: JSON.stringify(makeInput()),
    });
    assert.equal(r.status, 403, `Host 与 Origin 主机名不一致应拒绝；实际 ${r.status}`);
  } finally {
    s.close();
  }
});

test('AUDIT-D2 Host=127.0.0.1 但 Origin=localhost（同端口）→ 应拒绝', async () => {
  const s = await startTestServer('audit-host-origin-2');
  try {
    const r = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: `127.0.0.1:${s.port}`,
        origin: `http://localhost:${s.port}`,
      },
      body: JSON.stringify(makeInput()),
    });
    assert.equal(r.status, 403, `Host 与 Origin 主机名不一致应拒绝；实际 ${r.status}`);
  } finally {
    s.close();
  }
});

test('AUDIT-D3 Host 与 Origin 完全一致时放行（防过严）', async () => {
  const s = await startTestServer('audit-host-origin-ok');
  try {
    const r = await raw(s.port, {
      path: '/api/feedback',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: `127.0.0.1:${s.port}`,
        origin: `http://127.0.0.1:${s.port}`,
      },
      body: JSON.stringify(makeInput()),
    });
    assert.equal(r.status, 200, `完全同源应放行；实际 ${r.status} ${r.body.slice(0, 120)}`);
  } finally {
    s.close();
  }
});
