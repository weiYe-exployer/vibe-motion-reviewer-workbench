/** P2 集成测试公共设施。
 *
 * 约定（总指挥审计）：
 * - 被测项目来自 `test/fixtures/mini`（1 合成 1920×1080×90f），运行时复制到
 *   `<home>/tmp/vr-mini-<随机>` 唯一目录；**不依赖仓库外的固定夹具目录**。
 * - 写入一律重定向到 `<home>/tmp/` 下唯一 review 目录，绝不碰夹具 review 目录。
 * - 服务在进程内 `startServer()` 启动，端口 0 自动分配。
 * - Host 头伪造必须用 `node:http`（fetch 禁止改 Host）。
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {startServer, type ServerHandle} from '../../src/server/index.ts';
import {resolveProject} from '../../src/server/project.ts';
import {tempRoot, uniqueDir, fixtureCopy} from '../support/fixtures.ts';

/** 本次测试进程共享的最小夹具副本（唯一目录，进程退出时清理）。 */
export const FIXTURE = fixtureCopy('mini');
/** `<home>/tmp`，不来自 process.env.HOME 的 /tmp 回退。 */
export const TMP = tempRoot();
export const MINI = {
  id: 'Mini-16x9',
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 90,
  folderName: null,
};

/** 本模块被 node --test 默认 glob 当作测试文件执行（test 目录下所有文件），
 *  但它不含用例。真实断言计数请用显式 glob：
 *  `node --test test/unit/ test/integration/` 或只跑 `*.test.ts`。
 */
/** 每次调用创建唯一的 review 目录（不预删除固定路径）。 */
export function freshReviewDir(name: string): string {
  return uniqueDir(`vr-review-${name}`);
}

export type TestServer = {
  handle: ServerHandle;
  port: number;
  origin: string;
  reviewDir: string;
  close: () => void;
};

export async function startTestServer(
  name: string,
  opts: {reviewDir?: string; compositions?: unknown} = {},
): Promise<TestServer> {
  const reviewDir = opts.reviewDir ?? freshReviewDir(name);
  const project = resolveProject(FIXTURE, {reviewDir});
  const handle = await startServer(project, {port: 0, onLog: () => {}});
  return {
    handle,
    port: handle.port,
    origin: `http://127.0.0.1:${handle.port}`,
    reviewDir,
    close: () => handle.close(),
  };
}

export type RawResult = {status: number; body: string; headers: http.IncomingHttpHeaders};

/** 原始 HTTP 请求，可伪造 Host / Origin。 */
export function raw(
  port: number,
  opts: {
    path: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
  },
): Promise<RawResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: opts.path,
        method: opts.method ?? 'GET',
        headers: opts.headers ?? {},
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () =>
          resolve({status: res.statusCode ?? 0, body: data, headers: res.headers}),
        );
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

/** 带正确 Origin 的 JSON 请求。 */
export function api(
  server: TestServer,
  method: string,
  p: string,
  body?: unknown,
): Promise<RawResult> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    origin: server.origin,
  };
  return raw(server.port, {
    path: p,
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function json<T = any>(result: RawResult): T {
  return JSON.parse(result.body) as T;
}

/** 原生序列锚点（`seq:` + 结构键，`actId` 恒 null；裁决 U3/U4）。 */
export function makeNativeAnchor(
  absoluteFrame: number,
  key: string,
  absFrom = 0,
): Record<string, unknown> {
  return {
    absoluteFrame,
    shotId: `seq:${key}`,
    shotRelativeFrame: absoluteFrame - absFrom,
    actId: null,
    actRelativeFrame: null,
  };
}

export function makeInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    compositionId: MINI.id,
    frameAnchor: {
      absoluteFrame: 10,
      shotId: MINI.id,
      shotRelativeFrame: 10,
      actId: null,
      actRelativeFrame: null,
    },
    fingerprint: null,
    category: 'other',
    text: '集成测试意见',
    severity: 'normal',
    ...overrides,
  };
}

/** 目录下所有文件的 sha256 快照（用于证明源码零写入）。 */
export function hashTree(dir: string): Record<string, string> {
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
