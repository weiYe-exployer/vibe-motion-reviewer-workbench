/** 审计复现目标（总指挥 2026-11-30）：MD 正文篡改自愈、时间轴变化触发投影更新、
 *  显式表绑定前/绑定后新锚定校验、同源需匹配当前 Host/Origin。
 *
 * 这些用例按「应有行为」写；当前实现未满足的会在报告中如实记为失败，等开发修复后复测。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {startServer} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {startTestServer, api, raw, json, makeInput, freshReviewDir, MINI, FIXTURE} from './helpers.ts';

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

// ---------------------------------------------------------------- B. 时间轴变化应触发投影更新

test('AUDIT-B JSON 不变、时间轴表变化（重启后）应重渲染 feedback.md', async () => {
  const reviewDir = freshReviewDir('audit-timeline-change');
  const tl1 = {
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
  fs.writeFileSync(path.join(reviewDir, 'timeline.json'), JSON.stringify(tl1));

  const first = await startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}});
  try {
    const origin = `http://127.0.0.1:${first.port}`;
    await raw(first.port, {
      method: 'PUT',
      path: '/api/compositions',
      headers: {'content-type': 'application/json', origin},
      body: JSON.stringify([MINI]),
    });
    await raw(first.port, {
      method: 'POST',
      path: '/api/feedback',
      headers: {'content-type': 'application/json', origin},
      body: JSON.stringify(
        makeInput({
          frameAnchor: {
            absoluteFrame: 10,
            shotId: 'S1',
            shotRelativeFrame: 10,
            actId: null,
            actRelativeFrame: null,
          },
        }),
      ),
    });
  } finally {
    first.close();
  }

  const before = fs.readFileSync(mdPathOf(reviewDir), 'utf8');
  assert.match(before, /^## Mini-16x9 · S1 · 1 条$/m, '前置条件：首轮 md 分组应为 S1');

  // 时间轴改：镜头改名 + 幕表变化（JSON 意见不变）
  const tl2 = {
    version: 1,
    compositions: {
      'Mini-16x9': {
        version: 1,
        fps: 30,
        acts: [],
        shots: [{shotId: 'S1-RENAMED', start: 0, durationInFrames: 50, actId: null}],
      },
    },
  };
  fs.writeFileSync(path.join(reviewDir, 'timeline.json'), JSON.stringify(tl2));

  const second = await startServer(resolveProject(FIXTURE, {reviewDir}), {port: 0, onLog: () => {}});
  try {
    // 触发读路径自愈
    await raw(second.port, {path: '/api/feedback'});
  } finally {
    second.close();
  }

  const after = fs.readFileSync(mdPathOf(reviewDir), 'utf8');
  assert.notEqual(after, before, '时间轴变化后 md 未重渲染（当前自愈只看 JSON hash）');
  assert.match(
    after,
    /^## Mini-16x9 · S1-RENAMED · 1 条$/m,
    'md 分组未按新时间轴重算',
  );
});

// ---------------------------------------------------------------- C. 显式表的新锚定校验

function timelineWithShot() {
  return {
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
}

test('AUDIT-C1 有显式表但绑定未就绪（pending）时，不得静默接受新锚定', async () => {
  const s = await startTestServer('audit-pending-anchor', {timeline: timelineWithShot()});
  try {
    const health = json(await api(s, 'GET', '/api/health'));
    assert.equal(health.timeline.binding, 'pending', '前置条件：未 PUT 前应为 pending');

    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: 10,
          shotId: 'S1',
          shotRelativeFrame: 999, // 与表不一致
          actId: null,
          actRelativeFrame: null,
        },
      }),
    );
    assert.notEqual(
      r.status,
      200,
      `绑定未就绪时不应静默接受新锚定；实际 ${r.status} ${r.body.slice(0, 120)}`,
    );
  } finally {
    s.close();
  }
});

test('AUDIT-C2 已绑定的锚值必须与当前表一致（shotRelativeFrame 不符 → 拒绝）', async () => {
  const s = await startTestServer('audit-bound-relative', {timeline: timelineWithShot()});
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
          shotRelativeFrame: 999,
          actId: null,
          actRelativeFrame: null,
        },
      }),
    );
    assert.notEqual(r.status, 200, `锚值与表不一致应拒绝；实际 ${r.status} ${r.body.slice(0, 120)}`);
  } finally {
    s.close();
  }
});

test('AUDIT-C3 已绑定的锚值：绝对帧落在该镜头区间外 → 拒绝', async () => {
  const s = await startTestServer('audit-bound-outside', {timeline: timelineWithShot()});
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const r = await api(
      s,
      'POST',
      '/api/feedback',
      makeInput({
        frameAnchor: {
          absoluteFrame: 70, // S1 = [0,50)
          shotId: 'S1',
          shotRelativeFrame: 20,
          actId: null,
          actRelativeFrame: null,
        },
      }),
    );
    assert.notEqual(r.status, 200, `绝对帧越出镜头应拒绝；实际 ${r.status} ${r.body.slice(0, 120)}`);
  } finally {
    s.close();
  }
});

test('AUDIT-C4 已绑定的锚值合法时仍应接受（防过严）', async () => {
  const s = await startTestServer('audit-bound-ok', {timeline: timelineWithShot()});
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
    assert.equal(r.status, 200, `合法锚定应接受；实际 ${r.status} ${r.body.slice(0, 120)}`);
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
