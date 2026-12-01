/** 验收证据：CLI 冷启动耗时 + 被审项目源码字节不变。
 *
 * 可复现命令（仓库根）：
 *   node --test test/integration/acceptance.test.ts
 * 或整体：
 *   npm ci && npm run build
 *   node --test test/unit/*.test.ts test/integration/*.test.ts
 *   TMPDIR="$(node -p "require('os').homedir()")/tmp" node --test test/e2e/*.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {fixtureCopy, uniqueDir} from '../support/fixtures.ts';

const CLI = path.resolve(import.meta.dirname, '../../bin/vibe-review.mjs');

/** 目录树 sha256 快照。 */
function hashTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        out[path.relative(dir, full)] = crypto
          .createHash('sha256')
          .update(fs.readFileSync(full))
          .digest('hex');
      }
    }
  };
  walk(dir);
  return out;
}

function httpJson(url: string): Promise<{status: number; body: any}> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let body: any = null;
        try {
          body = JSON.parse(data);
        } catch {
          body = data;
        }
        resolve({status: res.statusCode ?? 0, body});
      });
    });
    req.on('error', reject);
  });
}

function httpRequest(
  url: string,
  method: string,
  body: unknown,
  origin: string,
): Promise<{status: number; body: string}> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      url,
      {
        method,
        headers: {
          'content-type': 'application/json',
          origin,
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({status: res.statusCode ?? 0, body: data}));
      },
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

test('验收：CLI 冷启动 ≤ 5 秒（--force 强制重打包），且 API 可用', async () => {
  const fixture = fixtureCopy('mini');
  const review = uniqueDir('vr-acceptance-review');

  const started = Date.now();
  const child = spawn(
    process.execPath,
    [CLI, fixture, '--no-open', '--port', '0', '--review-dir', review, '--force'],
    {stdio: ['ignore', 'pipe', 'pipe']},
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (c) => (stdout += c));
  child.stderr.on('data', (c) => (stderr += c));

  let url: string;
  try {
    url = await new Promise<string>((resolve, reject) => {
      const deadline = Date.now() + 120000;
      const tick = setInterval(() => {
        const m = /http:\/\/127\.0\.0\.1:\d+/.exec(stdout);
        if (m) {
          clearInterval(tick);
          resolve(m[0]);
        } else if (child.exitCode !== null) {
          clearInterval(tick);
          reject(new Error(`CLI 退出 ${child.exitCode}\n${stdout}\n${stderr}`));
        } else if (Date.now() > deadline) {
          clearInterval(tick);
          reject(new Error(`CLI 超时\n${stdout}\n${stderr}`));
        }
      }, 100);
    });
    const elapsed = Date.now() - started;

    const health = await httpJson(`${url}/api/health`);
    assert.equal(health.status, 200);

    const put = await httpRequest(
      `${url}/api/compositions`,
      'PUT',
      [{id: 'Mini-16x9', width: 1920, height: 1080, fps: 30, durationInFrames: 90, folderName: null}],
      url,
    );
    assert.equal(put.status, 200);

    const post = await httpRequest(
      `${url}/api/feedback`,
      'POST',
      {
        compositionId: 'Mini-16x9',
        frameAnchor: {
          absoluteFrame: 10,
          shotId: 'Mini-16x9',
          shotRelativeFrame: 10,
          actId: null,
          actRelativeFrame: null,
        },
        fingerprint: null,
        category: 'other',
        text: '验收',
        severity: 'normal',
      },
      url,
    );
    assert.equal(post.status, 200);

    const list = await httpJson(`${url}/api/feedback`);
    assert.equal(list.body.notes.length, 1);

    assert.ok(elapsed <= 5000, `冷启动 ${elapsed}ms 超过 5 秒验收线`);
    // 落盘位置只在 review 目录
    assert.ok(fs.existsSync(path.join(review, 'feedback.json')));
    assert.ok(fs.existsSync(path.join(review, 'feedback.md')));
  } finally {
    child.kill('SIGINT');
    await new Promise((r) => child.once('close', r));
  }
});

test('验收：一轮增删改查后，被审项目 src/ 与 public/ 字节不变', async () => {
  const fixture = fixtureCopy('mini');
  const srcBefore = hashTree(path.join(fixture, 'src'));
  const publicDir = path.join(fixture, 'public');
  const publicBefore = fs.existsSync(publicDir) ? hashTree(publicDir) : {};

  const {startServer} = await import('../../src/server/index.ts');
  const {resolveProject} = await import('../../src/server/project.ts');
  const review = uniqueDir('vr-acceptance-source');
  const handle = await startServer(resolveProject(fixture, {reviewDir: review}), {
    port: 0,
    onLog: () => {},
  });

  try {
    const origin = handle.url;
    await httpRequest(
      `${origin}/api/compositions`,
      'PUT',
      [{id: 'Mini-16x9', width: 1920, height: 1080, fps: 30, durationInFrames: 90, folderName: null}],
      origin,
    );
    const created = await httpRequest(
      `${origin}/api/feedback`,
      'POST',
      {
        compositionId: 'Mini-16x9',
        frameAnchor: {
          absoluteFrame: 5,
          shotId: 'Mini-16x9',
          shotRelativeFrame: 5,
          actId: null,
          actRelativeFrame: null,
        },
        fingerprint: null,
        category: 'other',
        text: '源码不变验证',
        severity: 'normal',
      },
      origin,
    );
    assert.equal(created.status, 200);
    const id = JSON.parse(created.body).id;

    await httpRequest(
      `${origin}/api/feedback`,
      'POST',
      {
        id,
        compositionId: 'Mini-16x9',
        frameAnchor: {
          absoluteFrame: 5,
          shotId: 'Mini-16x9',
          shotRelativeFrame: 5,
          actId: null,
          actRelativeFrame: null,
        },
        fingerprint: null,
        category: 'other',
        text: '更新后的文本',
        severity: 'nit',
      },
      origin,
    );
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        `${origin}/api/feedback/${id}`,
        {method: 'DELETE', headers: {origin}},
        (res) => {
          res.resume();
          res.on('end', () => resolve());
        },
      );
      req.on('error', reject);
      req.end();
    });
    await httpJson(`${origin}/api/feedback`);
  } finally {
    handle.close();
  }

  assert.deepEqual(hashTree(path.join(fixture, 'src')), srcBefore, '被审项目 src/ 被写入');
  if (Object.keys(publicBefore).length > 0) {
    assert.deepEqual(hashTree(publicDir), publicBefore, '被审项目 public/ 被写入');
  }
});
