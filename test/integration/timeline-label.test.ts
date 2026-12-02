/** R10-NAV-06 服务端 `label` 透传与致命校验（集成，N-I01…N-I04）。
 *
 * 基线校验器丢弃未知字段 `label`，且空串 label 被静默接受；
 * 本文件在未实现时按预期红。
 * 契约来源：[实现设计 §4.8](../../doc/ui-nav-and-aspect-design.md)。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {startTestServer, freshReviewDir, api, json, TMP, FIXTURE, MINI} from './helpers.ts';

const CLI = path.resolve(import.meta.dirname, '../../bin/vibe-review.mjs');

const timeline = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  compositions: {
    [MINI.id]: {
      version: 1,
      fps: MINI.fps,
      acts: [{actId: 1, start: 0, durationInFrames: 90, label: '开场', ...overrides.act}],
      shots: [{shotId: 'S1', start: 0, durationInFrames: 90, actId: 1, ...overrides.shot}],
    },
  },
});

/** 跑 CLI 到自然退出（用于 V0 致命路径）。
 *
 * 若未在时限内退出（基线把非法 label 静默接受、服务正常启动），主动结束子进程，
 * 返回 `code: 'still-running'` 供断言给出「应致命退出」的可读失败，而不是挂 120 秒。
 */
function runCli(
  args: string[],
  timeoutMs = 45000,
): Promise<{code: number | null | 'still-running'; stdout: string; stderr: string}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: {...process.env, TMPDIR: TMP},
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      resolve({code: 'still-running', stdout, stderr});
    }, timeoutMs);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({code, stdout, stderr});
    });
  });
}

// ---------------------------------------------------------------- N-I01 透传

test('N-I01 GET /api/meta 透传 timelines 桶内的 label', async () => {
  const s = await startTestServer('label-pass', {timeline: timeline()});
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const meta = json(await api(s, 'GET', '/api/meta'));
    const bucket = meta.timelines?.[MINI.id];
    assert.ok(bucket, `缺少 timelines[${MINI.id}]：${JSON.stringify(meta.timelines)}`);
    assert.equal(bucket.acts[0].label, '开场');
    assert.equal(bucket.shots[0].label, undefined, '未提供 label 的镜头不得凭空补值');
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- N-I02 不泄漏进 MD

test('N-I02 feedback.md 分组标题仍为 compositionId · shotId · N 条，不含 label', async () => {
  const s = await startTestServer('label-md', {timeline: timeline()});
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const created = await api(s, 'POST', '/api/feedback', {
      compositionId: MINI.id,
      frameAnchor: {
        absoluteFrame: 10,
        shotId: 'S1',
        shotRelativeFrame: 10,
        actId: 1,
        actRelativeFrame: 10,
      },
      fingerprint: null,
      category: 'other',
      text: '带 label 的时间轴意见',
      severity: 'normal',
    });
    assert.equal(created.status, 200, created.body);

    const md = fs.readFileSync(path.join(s.reviewDir, 'feedback.md'), 'utf8');
    assert.match(md, new RegExp(`## ${MINI.id} · S1 · 1 条`));
    assert.doesNotMatch(md, /## .*开场/, 'label 不得进入分组标题');
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- N-I03 空 label 致命

test('N-I03 启动时 label 为空串 → 退出码 1，stderr 指向 acts[0].label', async () => {
  const review = freshReviewDir('label-bad');
  fs.writeFileSync(
    path.join(review, 'timeline.json'),
    JSON.stringify(timeline({act: {label: ''}})),
  );
  const r = await runCli([
    FIXTURE,
    '--no-open',
    '--review-dir',
    review,
    '--timeline',
    path.join(review, 'timeline.json'),
  ]);
  assert.notEqual(
    r.code,
    'still-running',
    `非法 label 未致命：服务照常启动，进程未退出\n${r.stdout}\n${r.stderr}`,
  );
  assert.equal(r.code, 1, `期望退出码 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /acts\[0\]\.label/);
});

// ---------------------------------------------------------------- N-I04 旧文件兼容

test('N-I04 旧 timeline（无 label）启动成功，桶内 act 无 label 键', async () => {
  const legacy = timeline();
  delete (legacy.compositions[MINI.id].acts[0] as any).label;
  delete (legacy.compositions[MINI.id].shots[0] as any).label;
  const s = await startTestServer('label-legacy', {timeline: legacy});
  try {
    await api(s, 'PUT', '/api/compositions', [MINI]);
    const meta = json(await api(s, 'GET', '/api/meta'));
    const bucket = meta.timelines?.[MINI.id];
    assert.ok(bucket);
    assert.equal('label' in bucket.acts[0], false);
    assert.equal('label' in bucket.shots[0], false);
  } finally {
    s.close();
  }
});
