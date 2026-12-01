/** HTTP 服务：路由、静态资源、安全与生命周期。
 *
 * 写入面只有 review 目录；被审项目源码永不写入。
 * 单实例：启动时取 `<review>/.server.lock` 租约，第二实例直接拒绝。
 */

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import type {ProjectContext} from './project.ts';
import {ensureReviewDirs, assertContainedOutputFiles} from './project.ts';
import {buildBundle, JSX_MANIFEST_FILENAME} from './bundle.ts';
import {readManifest} from './jsx-manifest.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import {findFile, sendFile, classifyPath} from './static.ts';
import type {MetaResponse, Note, NoteInput, CompositionInfo} from '../shared/types.ts';
import type {Timeline} from '../shared/frame-anchor.ts';
import {acquireLock, LockBusyError, type HeldLock} from './lock.ts';
import {
  loadTimelineFile,
  bindTimeline,
  timelineFor,
  type TimelineState,
} from './timeline.ts';
import {
  prepareStore,
  readNotes,
  mutateNotes,
  healMarkdown,
  backupForReset,
  LegacyFeedbackError,
  type FeedbackPaths,
} from './feedback-store.ts';
import {
  sendJson,
  readJsonBody,
  parseNoteInput,
  applyNoteInput,
  checkWriteOrigin,
  isLoopbackHostname,
  hostnameOf,
  newNoteId,
  timelineMeta,
} from './api.ts';

export type ServerHandle = {
  port: number;
  url: string;
  close: () => void;
};

export type StartOptions = {
  port?: number;
  force?: boolean;
  forceReset?: boolean;
  allowShared?: boolean;
  onLog?: (msg: string) => void;
  /** 用于日志/测试；缺省 Date.now。 */
  now?: () => string;
};

type State = {
  project: ProjectContext;
  bundleDir: string;
  port: number;
  compositions: CompositionInfo[];
  timeline: TimelineState;
  paths: FeedbackPaths;
  warnings: Array<{code: string; compositionId: string | null; message?: string}>;
  serverLock: HeldLock | null;
  now: () => string;
  /** 构建期生成的 JSX 定义 manifest（可信来源；缺失时为 null）。 */
  jsxManifest: JsxManifest | null;
};

export async function startServer(
  project: ProjectContext,
  opts: StartOptions = {},
): Promise<ServerHandle> {
  const log = opts.onLog ?? (() => {});
  ensureReviewDirs(project);
  assertContainedOutputFiles(project.reviewDir, [
    project.feedbackJson,
    project.feedbackMd,
    project.writeLock,
    project.serverLock,
  ]);

  // 时间轴 V0 结构校验（致命，失败即抛错由 CLI 退出）。
  const loaded = loadTimelineFile(project.timelineJson);
  if (!loaded.ok) {
    const detail = loaded.issues
      .map((i) => `  ${i.path}：${i.message}`)
      .join('\n');
    throw new Error(`${loaded.message}${detail ? `\n${detail}` : ''}`);
  }

  const paths: FeedbackPaths = {
    reviewDir: project.reviewDir,
    feedbackJson: project.feedbackJson,
    feedbackMd: project.feedbackMd,
    writeLock: project.writeLock,
  };

  const prepared = await prepareStore(paths, {
    getTimelines: () => timelineRecord(loaded.state),
  });
  if (prepared.legacy) {
    if (!opts.forceReset) {
      const legacy = readNotes(project.feedbackJson);
      throw new LegacyFeedbackError(
        project.feedbackJson,
        legacy.kind === 'legacy' ? legacy.issues : [],
      );
    }
    const backup = backupForReset(project.feedbackJson);
    log(`已备份旧数据到 ${backup.backupFile}`);
    writeEmpty(paths);
  }

  // 单实例租约。
  let serverLock: HeldLock | null = null;
  try {
    serverLock = await acquireLock(project.serverLock, {
      purpose: 'server-lease',
      timeoutMs: 1500,
    });
  } catch (err) {
    if (err instanceof LockBusyError) {
      throw new Error(
        `该 review 目录已被另一个工作台实例占用：${project.reviewDir}（${err.message}）`,
      );
    }
    throw err;
  }

  try {
    log(`打包 ${project.name} …`);
    const built = await buildBundle(project, {
      force: opts.force,
      onProgress: (p) => log(`打包 ${p}%`),
    });
    log(
      built.cached
        ? `命中缓存：${built.outDir}`
        : `打包完成 ${built.elapsedMs}ms → ${built.outDir}`,
    );

    const state: State = {
      project,
      bundleDir: built.outDir,
      port: 0,
      compositions: [],
      timeline: loaded.state,
      paths,
      warnings: [],
      serverLock,
      now: opts.now ?? (() => new Date().toISOString()),
      jsxManifest: readManifest(path.join(built.outDir, JSX_MANIFEST_FILENAME)),
    };

    const server = http.createServer((req, res) => {
      handleRequest(req, res, state, log).catch((err) => {
        if (!res.headersSent) {
          sendJson(res, 500, {error: `内部错误：${(err as Error).message}`});
        } else {
          res.end();
        }
      });
    });

    const port = await listen(server, opts.port);
    state.port = port;

    const handle: ServerHandle = {
      port,
      url: `http://127.0.0.1:${port}`,
      close: () => {
        server.close();
        state.serverLock?.release();
      },
    };
    return handle;
  } catch (err) {
    serverLock?.release();
    throw err;
  }
}

function writeEmpty(paths: FeedbackPaths): void {
  const tmp = path.join(
    paths.reviewDir,
    `.feedback.json.reset.${process.pid}.${Date.now()}.tmp`,
  );
  fs.writeFileSync(tmp, '[]\n');
  fs.renameSync(tmp, paths.feedbackJson);
}

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  state: State,
  log: (msg: string) => void,
): Promise<void> {
  const host = hostnameOf(req.headers.host);
  if (!isLoopbackHostname(host)) {
    sendJson(res, 403, {error: `Host 不受信任：${req.headers.host ?? '(缺失)'}`});
    return;
  }

  const method = req.method ?? 'GET';
  const isWrite = method !== 'GET' && method !== 'HEAD';
  if (isWrite) {
    const verdict = checkWriteOrigin(req.headers.origin, state.port, req.headers.host);
    if (!verdict.ok) {
      sendJson(res, 403, {error: verdict.reason});
      return;
    }
  }

  const rawUrl = req.url ?? '/';
  // 非法百分号编码（`/%`、`/%zz`、截断的 UTF-8 如 `/%E0%A4%A`）不得变成 500：
  // 直接按「非法请求路径」给 400，服务保持可用（测试设计 §4-4）。
  let urlPath: string;
  try {
    urlPath = decodeURIComponent(rawUrl.split('?')[0] ?? '/');
  } catch {
    sendJson(res, 400, {error: '请求路径包含非法的百分号编码'});
    return;
  }

  if (urlPath === '/api/health') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, {error: `不支持的方法：${method}（/api/health 只接受 GET）`});
      return;
    }
    sendJson(res, 200, {
      ok: true,
      timeline: {
        structural: state.timeline.structural,
        binding: state.timeline.binding,
      },
    });
    return;
  }

  if (urlPath === '/api/meta') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, {error: `不支持的方法：${method}（/api/meta 只接受 GET）`});
      return;
    }
    const meta: MetaResponse & Record<string, unknown> = {
      projectName: state.project.name,
      projectDir: state.project.dir,
      compositions: state.compositions,
      defaultCompositionId: pickDefault(state.compositions)?.id ?? '',
      ...timelineMeta(state.timeline),
      warnings: mergedWarnings(state),
    };
    sendJson(res, 200, meta);
    return;
  }

  if (urlPath === '/api/compositions') {
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      if (!body.ok) {
        sendJson(res, body.status, {error: body.message});
        return;
      }
      const compositions = parseCompositions(body.value);
      if (!compositions) {
        sendJson(res, 400, {error: '请求体必须是 CompositionInfo 数组'});
        return;
      }
      state.compositions = compositions;
      state.timeline = bindTimeline(state.timeline, compositions);
      log(
        `已注册 ${compositions.length} 个合成；时间轴绑定：${state.timeline.binding}`,
      );
      // 绑定成功后立刻用有效表自愈一次：时间轴是 MD 投影的输入之一（F1）。
      await refreshProjection(state, log);
      sendJson(res, 200, {ok: true, ...timelineMeta(state.timeline), warnings: mergedWarnings(state)});
      return;
    }
    sendJson(res, 405, {error: `不支持的方法：${method}`});
    return;
  }

  if (urlPath === '/api/jsx-manifest') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, {error: `不支持的方法：${method}（/api/jsx-manifest 只接受 GET）`});
      return;
    }
    // 只暴露定义表；file 均为项目相对路径，不含项目外路径或绝对路径。
    sendJson(res, 200, state.jsxManifest ?? {version: 1, definitions: {}});
    return;
  }

  if (urlPath === '/api/feedback') {
    if (method === 'GET') {
      await handleListFeedback(res, state);
      return;
    }
    if (method === 'POST') {
      await handleCreateFeedback(req, res, state, log);
      return;
    }
    sendJson(res, 405, {error: `不支持的方法：${method}`});
    return;
  }

  const deleteMatch = /^\/api\/feedback\/(.+)$/.exec(urlPath);
  if (deleteMatch) {
    if (method !== 'DELETE') {
      sendJson(res, 405, {error: `不支持的方法：${method}`});
      return;
    }
    // urlPath 已经过整体解码，这里再解码一次只为兼容被双重编码的 id；
    // 失败时退回原文，不让非法编码抛到 500。
    let noteId = deleteMatch[1];
    try {
      noteId = decodeURIComponent(noteId);
    } catch {
      // 保持原样
    }
    await handleDeleteFeedback(res, state, noteId, log);
    return;
  }

  if (urlPath.startsWith('/api/')) {
    sendJson(res, 404, {error: `未知端点：${urlPath}`});
    return;
  }

  // 目标项目 public/ 资源：staticFile() 在 remotion_staticBase='/public' 下会带前缀。
  // 说明：safeJoin 内部只剥**一个**前导 '/'，因此这里不再预剥，
  // 否则 '//etc/passwd' 会被剥两次而绕过绝对路径拒绝。
  const assetUrl = urlPath.startsWith('/public/')
    ? urlPath.slice('/public'.length)
    : urlPath;
  const asset = findFile([state.project.publicDir], assetUrl);
  if (asset) {
    sendFile(req, res, asset);
    return;
  }

  const file = findFile([state.bundleDir], urlPath === '/' ? '/index.html' : urlPath);
  if (file) {
    sendFile(req, res, file);
    return;
  }

  // 路径非法（穿越/反斜杠/NUL/符号链接逃逸）与单纯不存在区分开，便于排查。
  const illegal = classifyPath(assetUrl);
  if (!illegal.ok) {
    sendJson(res, 403, {error: `路径被拒绝：${illegal.reason}`});
    return;
  }

  res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
  res.end(`404 ${urlPath}`);
}

async function handleListFeedback(
  res: http.ServerResponse,
  state: State,
): Promise<void> {
  const result = readNotes(state.paths.feedbackJson);
  if (result.kind === 'legacy') {
    sendJson(res, 500, {
      error: new LegacyFeedbackError(state.paths.feedbackJson, result.issues).message,
    });
    return;
  }
  const notes = result.notes;
  await refreshProjection(state, () => {});
  sendJson(res, 200, {notes});
}

async function handleCreateFeedback(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  state: State,
  log: (msg: string) => void,
): Promise<void> {
  const body = await readJsonBody(req);
  if (!body.ok) {
    sendJson(res, body.status, {error: body.message});
    return;
  }
  const parsed = parseNoteInput(body.value);
  if (!parsed.ok) {
    sendJson(res, parsed.status, {error: parsed.message, issues: parsed.issues});
    return;
  }

  try {
    let created: Note | null = null;
    const outcome = await mutateNotes(
      state.paths,
      {getTimelines: () => timelineRecord(state.timeline)},
      (notes) => {
        const applied = applyNoteInput(parsed.value, {
          existing: notes,
          compositions: state.compositions,
          timelines: (id) => timelineFor(state.timeline, id),
          timelineStatus: (id) => {
            const source = state.timeline.source[id];
            return {
              hasBucket: source === 'file' || source === 'invalid',
              binding: state.timeline.binding,
              invalid: source === 'invalid',
              errors: state.timeline.errors[id],
            };
          },
          now: state.now,
          newId: newNoteId,
          jsxManifest: state.jsxManifest,
        });
        if (!applied.ok) {
          throw new ApiError(applied.status, applied.message);
        }
        created = applied.note;
        return applied.notes;
      },
    );
    if (outcome.healed) {
      state.warnings = state.warnings.filter((w) => w.code !== 'md-heal-failed');
    } else {
      state.warnings = [
        ...state.warnings.filter((w) => w.code !== 'md-heal-failed'),
        {code: 'md-heal-failed', compositionId: null},
      ];
      log('feedback.md 写入失败，已记录；下次 GET 会重试自愈');
    }
    sendJson(res, 200, created as unknown as Note);
  } catch (err) {
    if (err instanceof ApiError) {
      sendJson(res, err.status, {error: err.message});
      return;
    }
    if (err instanceof LegacyFeedbackError) {
      sendJson(res, 500, {error: err.message});
      return;
    }
    throw err;
  }
}

async function handleDeleteFeedback(
  res: http.ServerResponse,
  state: State,
  id: string,
  log: (msg: string) => void,
): Promise<void> {
  let removed = false;
  try {
    const outcome = await mutateNotes(
      state.paths,
      {getTimelines: () => timelineRecord(state.timeline)},
      (notes) => {
        const index = notes.findIndex((n) => n.id === id);
        if (index === -1) return notes;
        removed = true;
        return notes.filter((n) => n.id !== id);
      },
    );
    if (outcome.healed) {
      state.warnings = state.warnings.filter((w) => w.code !== 'md-heal-failed');
    } else {
      state.warnings = [
        ...state.warnings.filter((w) => w.code !== 'md-heal-failed'),
        {code: 'md-heal-failed', compositionId: null},
      ];
      log('feedback.md 写入失败，已记录；下次 GET 会重试自愈');
    }
  } catch (err) {
    if (err instanceof LegacyFeedbackError) {
      sendJson(res, 500, {error: err.message});
      return;
    }
    throw err;
  }
  if (!removed) {
    sendJson(res, 404, {error: `意见不存在：${id}`});
    return;
  }
  sendJson(res, 200, {ok: true, id});
}

class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function timelineRecord(state: TimelineState): Record<string, Timeline | null> {
  const out: Record<string, Timeline | null> = {};
  for (const [id, source] of Object.entries(state.source)) {
    out[id] = source === 'file' ? state.buckets[id] ?? null : null;
  }
  return out;
}

/**
 * 用当前 notes + 当前时间轴重渲染 MD，并同步运行时 warning（F1 / F4）。
 *
 * 时间轴是 MD 投影的另一维输入：镜头改名/删除、幕表变化、表从有到无，
 * 都必须让 MD 跟着变。因此这里以「完整渲染结果」为比对基准，
 * 而不是只看 JSON hash。
 */
async function refreshProjection(state: State, log: (msg: string) => void): Promise<boolean> {
  const healed = await healMarkdown(state.paths, {
    getTimelines: () => timelineRecord(state.timeline),
  });
  if (healed) {
    state.warnings = state.warnings.filter((w) => w.code !== 'md-heal-failed');
  } else {
    state.warnings = [
      ...state.warnings.filter((w) => w.code !== 'md-heal-failed'),
      {code: 'md-heal-failed', compositionId: null},
    ];
    log('feedback.md 投影失败，已记录；下次 GET / meta 会重试');
  }
  return healed;
}

/** `/api/meta` 的 warnings：时间轴 warnings + 运行时 warnings（去重）。 */
function mergedWarnings(state: State): Array<{code: string; compositionId: string | null; message?: string}> {
  const out: Array<{code: string; compositionId: string | null; message?: string}> = [
    ...state.timeline.warnings,
  ];
  for (const warning of state.warnings) {
    if (!out.some((w) => w.code === warning.code && w.compositionId === warning.compositionId)) {
      out.push(warning);
    }
  }
  return out;
}

function parseCompositions(value: unknown): CompositionInfo[] | null {
  if (!Array.isArray(value)) return null;
  const list: CompositionInfo[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
    if (typeof raw.width !== 'number' || typeof raw.height !== 'number') return null;
    if (typeof raw.fps !== 'number' || typeof raw.durationInFrames !== 'number') {
      return null;
    }
    list.push({
      id: raw.id,
      width: raw.width,
      height: raw.height,
      fps: raw.fps,
      durationInFrames: raw.durationInFrames,
      folderName: typeof raw.folderName === 'string' ? raw.folderName : null,
      defaultProps:
        typeof raw.defaultProps === 'object' && raw.defaultProps !== null
          ? (raw.defaultProps as Record<string, unknown>)
          : undefined,
    });
  }
  return list;
}

function pickDefault(list: readonly CompositionInfo[]): CompositionInfo | null {
  if (list.length === 0) return null;
  return (
    list.find((c) => /-16x9$/.test(c.id)) ??
    list.find((c) => !/^Scene-/.test(c.id)) ??
    list[0]
  );
}

const DEFAULT_PORT = 4400;

function listen(server: http.Server, desired: number | undefined): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('error', onError);
      if (err.code === 'EADDRINUSE') {
        if (desired === undefined) {
          // 未指定端口：4400 被占用时回退系统空闲端口。
          listen(server, 0).then(resolve, reject);
          return;
        }
        reject(new Error(`端口 ${desired} 已被占用；请换一个 --port 或关闭占用进程`));
        return;
      }
      reject(err);
    };
    server.once('error', onError);
    server.listen(desired === undefined ? DEFAULT_PORT : desired, '127.0.0.1', () => {
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : desired ?? DEFAULT_PORT);
    });
  });
}
