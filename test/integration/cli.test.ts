/** R1 CLI 与生命周期（集成）：参数、退出码、端口、锁、review-dir、时间轴摄入。 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {startServer} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {startTestServer, freshReviewDir, api, json, TMP, FIXTURE, MINI} from './helpers.ts';

const CLI = path.resolve(import.meta.dirname, '../../bin/vibe-review.mjs');

type CliRun = {code: number | null; stdout: string; stderr: string};

/** 跑 CLI 到自然退出（用于错误路径）。 */
function runCli(args: string[], timeoutMs = 60000): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: {...process.env, TMPDIR: TMP},
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`CLI 超时未退出：${args.join(' ')}\n${stdout}\n${stderr}`));
    }, timeoutMs);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({code, stdout, stderr});
    });
  });
}

/** 启动 CLI 并等待 stdout 出现服务地址；返回子进程与地址。 */
async function startCli(args: string[]): Promise<{child: ReturnType<typeof spawn>; url: string; stdout: () => string; stderr: () => string}> {
  const child = spawn(process.execPath, [CLI, ...args], {
    env: {...process.env, TMPDIR: TMP},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout!.on('data', (c) => (out += c));
  child.stderr!.on('data', (c) => (err += c));
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const match = /http:\/\/127\.0\.0\.1:\d+/.exec(out);
    if (match) return {child, url: match[0], stdout: () => out, stderr: () => err};
    if (child.exitCode !== null) {
      throw new Error(`CLI 提前退出 code=${child.exitCode}\n${out}\n${err}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill('SIGKILL');
  throw new Error(`CLI 60s 内未打印地址\n${out}\n${err}`);
}

function stopCli(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('close', () => resolve());
    child.kill('SIGINT');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 5000);
  });
}

test('R1-CLI-01 目录不存在 → 退出码 1，可读错误', async () => {
  const r = await runCli(['/no/such/dir', '--no-open']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /不存在/);
  assert.doesNotMatch(r.stdout, /http:\/\/127\.0\.0\.1/);
});

test('R1-CLI-02 缺 package.json → 退出码 1', async () => {
  const dir = freshReviewDir('cli-no-pkg');
  const r = await runCli([dir, '--no-open']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /package\.json/);
});

test('R1-CLI-03 有 package.json 但无入口 → 退出码 1', async () => {
  const dir = freshReviewDir('cli-no-entry');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: 'x'}));
  const r = await runCli([dir, '--no-open']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /找不到.*入口|入口/);
});

test('R1-CLI-09 --help → 退出码 0，列出全部参数', async () => {
  const r = await runCli(['--help']);
  assert.equal(r.code, 0);
  for (const flag of ['--port', '--force', '--no-open', '--review-dir', '--force-reset', '--entry', '--timeline']) {
    assert.ok(r.stdout.includes(flag), `用法缺少 ${flag}`);
  }
  // R11-SEQ-05：--timeline 保留解析，但必须标注废弃。
  const timelineLine = r.stdout.split('\n').find((l) => l.includes('--timeline')) ?? '';
  assert.match(timelineLine, /废弃/, `--timeline 用法行未标注废弃：${timelineLine}`);
});

test('R1-CLI-11 无参数 → 退出码 1 并打印用法', async () => {
  const r = await runCli([]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /用法/);
});

test('R1-CLI-13 未知参数 → 退出码 1 并指出参数名', async () => {
  const r = await runCli([FIXTURE, '--foo', '--no-open']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--foo/);
});

test('R1-CLI-15 传入文件而非目录 → 退出码 1', async () => {
  const file = path.join(freshReviewDir('cli-file'), 'a.ts');
  fs.writeFileSync(file, 'export {};');
  const r = await runCli([file, '--no-open']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /不是目录|不存在/);
});

test('R1-CLI-04/05 启动只绑 127.0.0.1，非回环连接被拒', async () => {
  const review = freshReviewDir('cli-bind');
  const {child, url} = await startCli([FIXTURE, '--no-open', '--review-dir', review]);
  try {
    const port = Number(new URL(url).port);
    const ok = await new Promise<number>((resolve) => {
      const req = http.get({host: '127.0.0.1', port, path: '/api/health'}, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', () => resolve(0));
    });
    assert.equal(ok, 200);

    // 0.0.0.0 绑定探测：若只绑 127.0.0.1，连接本机其它地址应被拒
    const lanIp = await new Promise<string | null>((resolve) => {
      const probe = spawn('ipconfig', ['getifaddr', 'en0']);
      let out = '';
      probe.stdout.on('data', (c) => (out += c));
      probe.on('close', () => resolve(out.trim() || null));
      probe.on('error', () => resolve(null));
    });
    if (lanIp) {
      const refused = await new Promise<boolean>((resolve) => {
        const req = http.get({host: lanIp, port, path: '/api/health', timeout: 2000}, (res) => {
          res.resume();
          resolve(false);
        });
        req.on('error', () => resolve(true));
        req.on('timeout', () => {
          req.destroy();
          resolve(true);
        });
      });
      assert.ok(refused, `服务在非回环地址 ${lanIp}:${port} 可达，说明绑定了 0.0.0.0`);
    }
  } finally {
    await stopCli(child);
  }
});

test('R1-CLI-06 显式 --port 生效', async () => {
  const review = freshReviewDir('cli-port');
  const probe = http.createServer(() => {});
  const freePort = await new Promise<number>((resolve) => {
    probe.listen(0, '127.0.0.1', () => {
      const p = (probe.address() as any).port;
      probe.close(() => resolve(p));
    });
  });
  const {child, url} = await startCli([
    FIXTURE,
    '--no-open',
    '--port',
    String(freePort),
    '--review-dir',
    review,
  ]);
  try {
    assert.equal(new URL(url).port, String(freePort));
  } finally {
    await stopCli(child);
  }
});

test('R1-CLI-07 显式 --port 被占用 → 退出码 1，不静默换端口', async () => {
  const blocker = http.createServer(() => {});
  const busy = await new Promise<number>((resolve) => {
    blocker.listen(0, '127.0.0.1', () => resolve((blocker.address() as any).port));
  });
  const review = freshReviewDir('cli-port-busy');
  try {
    const r = await runCli([FIXTURE, '--no-open', '--port', String(busy), '--review-dir', review]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /已被占用/);
    assert.doesNotMatch(r.stdout, /http:\/\/127\.0\.0\.1/);
  } finally {
    blocker.close();
  }
});

/**
 * 尝试在 `127.0.0.1:4400` 上监听。
 *
 * 成功 → 返回我们自己的 server（调用方负责关闭），说明 4400 此刻空闲；
 * `EADDRINUSE` → 返回 null，说明 4400 已被别的进程（例如用户手工开的预览）占用。
 *
 * 其它错误原样抛出：不要把「探测本身失败」伪装成「端口被占用」。
 */
function tryHold4400(): Promise<http.Server | null> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(() => {});
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening);
      if (err.code === 'EADDRINUSE') resolve(null);
      else reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(4400, '127.0.0.1');
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

/** 直接对回环端口发 GET，返回状态码与解析后的 JSON（解析失败时返回原文）。 */
function getJson(port: number, p: string): Promise<{status: number; body: any}> {
  return new Promise((resolve, reject) => {
    const req = http.get({host: '127.0.0.1', port, path: p}, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let body: any = data;
        try {
          body = JSON.parse(data);
        } catch {
          /* 保留原文，由断言暴露问题 */
        }
        resolve({status: res.statusCode ?? 0, body});
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error(`GET ${p} 超时`)));
  });
}

/** 断言某个端口上的服务确实活着（/api/health 与 /api/meta 都可读）。
 *
 * 注意：`compositions` 由浏览器端收割后 PUT 回来，刚启动时是空数组，
 * 所以这里只断言服务契约成立，不断言合成列表非空。
 */
async function assertServiceUsable(port: number, label: string): Promise<void> {
  const health = await getJson(port, '/api/health');
  assert.equal(health.status, 200, `${label}：/api/health 应 200`);
  assert.equal(health.body?.ok, true, `${label}：/api/health 应返回 ok:true`);

  const meta = await getJson(port, '/api/meta');
  assert.equal(meta.status, 200, `${label}：/api/meta 应 200`);
  assert.equal(typeof meta.body?.projectName, 'string', `${label}：/api/meta 应返回 projectName`);
  assert.equal(
    'timelineBinding' in (meta.body ?? {}),
    false,
    `${label}：/api/meta 不应再返回 timelineBinding（裁决 U7）`,
  );
}

/**
 * R1 未指定端口：默认 4400；4400 不可用时回退到系统空闲端口，且服务可用。
 *
 * 本机经常并行开着用户自己的预览实例（占用 4400），旧用例无条件断言「必须是 4400」，
 * 会把这种正常使用场景误判成红灯。这里改成按**实际可观测状态**分支，两条分支都断言
 * 真正的契约，而不是跳过：
 *
 *  - 4400 空闲：断言默认端口就是 4400；再用自建的第二实例占住 4400 后，断言它回退。
 *  - 4400 已被占用（例如用户预览）：断言回退到非 4400 的端口，并且服务真的可用。
 *
 * 竞争窗口：探测与真正 listen 之间，别的进程可能抢到/释放 4400。因此「探测到空闲但
 * 实例没拿到 4400」不算失败，而是按「已被占用」分支断言——回退 + 服务可用仍然必须成立。
 * 探测本身若报非 EADDRINUSE 错误则直接抛出，不掩盖真实故障。
 *
 * 全程只读地观察 4400，**不会**停止、重启或改写任何占用它的进程。
 */
test('R1 未指定端口：默认 4400，被占用时回退且服务可用（兼容本机并行预览）', async (t) => {
  const probe = await tryHold4400();
  if (probe) {
    // 探测成功说明 4400 空闲；立刻释放，让被测实例有机会拿到它。
    await closeServer(probe);
  }

  const reviewA = freshReviewDir('cli-default-a');
  let a: Awaited<ReturnType<typeof startServer>> | null = null;
  let aClosed = false;
  const closeA = () => {
    if (a && !aClosed) {
      aClosed = true;
      a.close();
    }
  };
  a = await startServer(resolveProject(FIXTURE, {reviewDir: reviewA}), {onLog: () => {}});
  let held: http.Server | null = null;
  try {
    assert.ok(a.port > 0, `未指定端口应绑定一个有效端口，实际 ${a.port}`);

    if (probe && a.port === 4400) {
      // ---- 分支一：4400 空闲 → 默认端口必须就是 4400 ----
      t.diagnostic(`覆盖分支 A：4400 空闲，默认端口 = ${a.port}`);
      assert.equal(a.port, 4400, '4400 可用时默认应使用 4400');
      await assertServiceUsable(a.port, '默认 4400 实例');

      // 自建第二实例：先释放第一实例（它正占着 4400），再由测试自己占住 4400，
      // 然后启动 → 必须回退。若不先释放，`tryHold4400` 会被自己刚启动的实例挡住。
      closeA();
      held = await tryHold4400();
      assert.ok(held, '4400 本应空闲，测试自建阻塞失败');

      const reviewB = freshReviewDir('cli-default-b');
      const b = await startServer(resolveProject(FIXTURE, {reviewDir: reviewB}), {onLog: () => {}});
      try {
        t.diagnostic(`覆盖分支 A2：自建第二实例占住 4400 → 回退到 ${b.port}`);
        assert.notEqual(b.port, 4400, '4400 被占用后应回退到其它端口');
        assert.ok(b.port > 0);
        await assertServiceUsable(b.port, '回退实例');
      } finally {
        b.close();
      }
    } else {
      // ---- 分支二：4400 已被占用（用户预览，或探测后的竞争窗口）----
      t.diagnostic(
        probe
          ? `覆盖分支 B：探测到 4400 空闲，但启动前被其它进程抢走 → 回退到 ${a.port}`
          : `覆盖分支 B：4400 已被本机进程占用（未触碰该进程）→ 回退到 ${a.port}`,
      );
      assert.notEqual(a.port, 4400, '4400 被占用时应回退到其它端口');
      assert.ok(a.port > 0);
      await assertServiceUsable(a.port, '回退实例');
    }
  } finally {
    closeA();
    if (held) await closeServer(held);
  }
});

test('R1 单实例：同一 review-dir 第二个实例被拒（无 --allow-shared）', async () => {
  const review = freshReviewDir('cli-lock');
  const first = await startServer(resolveProject(FIXTURE, {reviewDir: review}), {port: 0, onLog: () => {}});
  try {
    await assert.rejects(
      () => startServer(resolveProject(FIXTURE, {reviewDir: review}), {port: 0, onLog: () => {}}),
      /已被另一个工作台实例占用/,
    );
  } finally {
    first.close();
  }
});

test('R1-CLI-16 SIGINT 后端口释放，可再次绑定', async () => {
  const review = freshReviewDir('cli-sigint');
  const {child, url} = await startCli([FIXTURE, '--no-open', '--review-dir', review]);
  const port = Number(new URL(url).port);
  await stopCli(child);
  await new Promise((r) => setTimeout(r, 300));
  const canRebind = await new Promise<boolean>((resolve) => {
    const s = http.createServer(() => {});
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
  assert.ok(canRebind, `端口 ${port} 未释放`);
});

test('R1-CLI-12 相对路径启动 → meta.projectDir 为规范化绝对路径', async () => {
  const review = freshReviewDir('cli-relative');
  const relative = path.relative(process.cwd(), FIXTURE);
  const {child, url} = await startCli([relative, '--no-open', '--review-dir', review]);
  try {
    const meta = await new Promise<any>((resolve, reject) => {
      const req = http.get(`${url}/api/meta`, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve(JSON.parse(d)));
      });
      req.on('error', reject);
    });
    assert.ok(path.isAbsolute(meta.projectDir));
    assert.equal(fs.realpathSync(meta.projectDir), fs.realpathSync(FIXTURE));
  } finally {
    await stopCli(child);
  }
});

test('R1-CLI-14 四种入口名都能被发现', async () => {
  for (const entry of ['src/index.ts', 'src/index.jsx', 'src/index.js', 'src/index.tsx']) {
    const dir = freshReviewDir(`cli-entry-${entry.replace(/[/.]/g, '-')}`);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: 'entry-test'}));
    fs.mkdirSync(path.join(dir, 'src'), {recursive: true});
    fs.writeFileSync(
      path.join(dir, entry),
      "import {registerRoot, Composition} from 'remotion';\nregisterRoot(() => null);\n",
    );
    // 只验证入口发现（不打包，避免依赖缺失导致假失败）
    const project = resolveProject(dir);
    assert.equal(path.relative(dir, project.entryPoint), entry);
  }
});

test('R1 --review-dir 指向项目根 / src/ → 退出码 1；项目外 → 放行', () => {
  const cases: Array<{label: string; dir: string; shouldThrow: boolean}> = [
    {label: '项目根', dir: FIXTURE, shouldThrow: true},
    {label: 'src', dir: path.join(FIXTURE, 'src'), shouldThrow: true},
    {label: '默认 review', dir: path.join(FIXTURE, 'review'), shouldThrow: false},
    {label: '项目外', dir: path.join(TMP, 'outside-review-check'), shouldThrow: false},
  ];
  for (const c of cases) {
    if (c.shouldThrow) {
      assert.throws(() => resolveProject(FIXTURE, {reviewDir: c.dir}), `应拒绝：${c.label}`);
    } else {
      assert.doesNotThrow(() => resolveProject(FIXTURE, {reviewDir: c.dir}), `应放行：${c.label}`);
    }
  }
});

test('R1 --review-dir 经符号链接指向 src/ → 拒绝（realpath 判定）', () => {
  const link = path.join(FIXTURE, 'review-link-src-test');
  fs.rmSync(link, {recursive: true, force: true});
  fs.symlinkSync(path.join(FIXTURE, 'src'), link);
  try {
    assert.throws(() => resolveProject(FIXTURE, {reviewDir: link}), /只能指向项目内的 review/);
  } finally {
    fs.rmSync(link, {recursive: true, force: true});
  }
});

test('R1 --entry 指定的入口不存在 → 退出码 1', async () => {
  const r = await runCli([FIXTURE, '--no-open', '--entry', '/no/such/entry.tsx']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--entry/);
});

test('R1 --timeline 任意值（含不存在路径）→ 服务正常启动、stderr 一次性废弃提示、不读文件', async () => {
  const review = freshReviewDir('cli-timeline-ignored');
  // 路径刻意不存在：若仍读盘/校验，必然失败。
  const missing = path.join(review, 'no-such-timeline.json');
  const cli = await startCli([
    FIXTURE,
    '--no-open',
    '--port',
    '0',
    '--review-dir',
    review,
    '--timeline',
    missing,
  ]);
  try {
    const port = Number(new URL(cli.url).port);
    const health = await getJson(port, '/api/health');
    assert.equal(health.status, 200, '--timeline 指向不存在路径时服务仍须可用');
    assert.equal(health.body?.ok, true);

    const meta = await getJson(port, '/api/meta');
    assert.equal(meta.status, 200);

    // 废弃提示只出现一次，且在 stderr。
    const stderr = cli.stderr();
    const hits = stderr.split('\n').filter((l) => l.includes('--timeline') || l.includes('废弃'));
    assert.ok(hits.length >= 1, `stderr 未打印 --timeline 废弃提示：${JSON.stringify(stderr)}`);
    assert.equal(
      stderr.split('\n').filter((l) => l.includes('自 v0.4.0 起被忽略')).length,
      1,
      `废弃提示应恰好出现一次：${JSON.stringify(stderr)}`,
    );
    assert.doesNotMatch(cli.stdout(), /废弃/, '废弃提示不应写 stdout');
  } finally {
    await stopCli(cli.child);
  }
});
