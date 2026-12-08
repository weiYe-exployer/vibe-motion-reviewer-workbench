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
import {buildBundle, bundleCacheDir, isCompleteBundle, JSX_MANIFEST_FILENAME} from './bundle.ts';
import {readManifest} from './jsx-manifest.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import {resolveAnchor} from '../shared/jsx-manifest.ts';
import {findFile, sendFile, classifyPath} from './static.ts';
import type {MetaResponse, Note, NoteInput, CompositionInfo, FeedbackView} from '../shared/types.ts';
import {isValidCompositionSize, pickDefaultComposition} from '../shared/composition.ts';
import {acquireLock, LockBusyError, type HeldLock} from './lock.ts';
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
  handoffNote,
  supersedeNote,
  withdrawNote,
  deleteNote,
  completeNote,
  reopenNote,
  type LedgerResult,
} from './ledger.ts';
import {isHistory, isReviewQueue, isTodo} from '../shared/ledger.ts';
import {renderFeedbackMd} from '../shared/feedback-md.ts';
import {
  sendJson,
  readJsonBody,
  parseNoteInput,
  parseCompleteInput,
  parseReopenInput,
  applyNoteInput,
  checkWriteOrigin,
  isLoopbackHostname,
  hostnameOf,
  newNoteId,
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
  paths: FeedbackPaths;
  warnings: Array<{code: string; compositionId: string | null; message?: string}>;
  serverLock: HeldLock | null;
  now: () => string;
  /** 构建期生成的 JSX 定义 manifest（可信来源；缺失时为 null）。 */
  jsxManifest: JsxManifest | null;
  /** 正在进行的按需重建（合并并发刷新请求，避免重复打包）。 */
  rebuilding: Promise<void> | null;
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

  const paths: FeedbackPaths = {
    reviewDir: project.reviewDir,
    feedbackJson: project.feedbackJson,
    feedbackMd: project.feedbackMd,
    writeLock: project.writeLock,
  };

  const prepared = await prepareStore(paths, {
    getCompositionFps: () => ({}),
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
      paths,
      warnings: [],
      serverLock,
      now: opts.now ?? (() => new Date().toISOString()),
      jsxManifest: readManifest(path.join(built.outDir, JSX_MANIFEST_FILENAME)),
      rebuilding: null,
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
    sendJson(res, 200, {ok: true});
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
      defaultCompositionId: pickDefaultComposition(state.compositions)?.id ?? '',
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
      const parsed = parseCompositions(body.value);
      if (!parsed.ok) {
        sendJson(res, 400, {error: parsed.message});
        return;
      }
      const compositions = parsed.list;
      state.compositions = compositions;
      log(`已注册 ${compositions.length} 个合成`);
      // 合成元数据是 MD 时间码的输入之一：注册后立刻自愈一次。
      await refreshProjection(state, log);
      sendJson(res, 200, {ok: true, warnings: mergedWarnings(state)});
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

  if (urlPath === '/api/feedback/handoff.md') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, {error: `不支持的方法：${method}（/api/feedback/handoff.md 只接受 GET）`});
      return;
    }
    await handleHandoffMarkdown(res, state);
    return;
  }

  if (urlPath === '/api/feedback') {
    if (method === 'GET') {
      const view = parseView(rawUrl);
      if (view === null) {
        sendJson(res, 400, {error: 'view 只能是 all / todo / review / history'});
        return;
      }
      await handleListFeedback(res, state, view);
      return;
    }
    if (method === 'POST') {
      await handleCreateFeedback(req, res, state, log);
      return;
    }
    sendJson(res, 405, {error: `不支持的方法：${method}`});
    return;
  }

  const noteRoute = matchNoteRoute(urlPath);
  if (noteRoute) {
    await handleNoteRoute(req, res, state, log, noteRoute);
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

  if (method === 'GET' && (urlPath === '/' || urlPath === '/index.html')) {
    await ensureFreshBundle(state, log);
  }

  const file = findFile([state.bundleDir], urlPath === '/' ? '/index.html' : urlPath);
  if (file) {
    sendFile(req, res, file, {cacheControl: 'no-store'});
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
  view: FeedbackView,
): Promise<void> {
  const result = readNotes(state.paths.feedbackJson);
  if (result.kind === 'legacy') {
    sendJson(res, 500, {
      error: new LegacyFeedbackError(state.paths.feedbackJson, result.issues).message,
    });
    return;
  }
  await refreshProjection(state, () => {});
  sendJson(res, 200, {notes: filterNotes(result.notes, view)});
}

/** 只读待办交接文档：仅含仍有效且待修复（`open`）的意见（R6-LEDGER-06）。 */
async function handleHandoffMarkdown(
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
  const todo = result.notes.filter(isTodo);
  const md = renderFeedbackMd(todo, {
    compositionFps: compositionFps(state.compositions),
    mode: 'handoff',
    // 交接文档里也不得把已知失效的原位置呈现为当前位置。
    resolveJsxAnchor: state.jsxManifest
      ? (anchor) => resolveAnchor({anchor, manifest: state.jsxManifest})
      : undefined,
  });
  res.writeHead(200, {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Length': Buffer.byteLength(md),
    'Cache-Control': 'no-store',
  });
  res.end(md);
}

function parseView(rawUrl: string): FeedbackView | null {
  const query = rawUrl.split('?')[1] ?? '';
  const params = new URLSearchParams(query);
  const view = params.get('view');
  if (view === null || view === '') return 'all';
  if (view === 'all' || view === 'todo' || view === 'review' || view === 'history') return view;
  return null;
}

function filterNotes(notes: readonly Note[], view: FeedbackView): Note[] {
  switch (view) {
    case 'todo':
      return notes.filter(isTodo);
    case 'review':
      return notes.filter(isReviewQueue);
    case 'history':
      return notes.filter(isHistory);
    default:
      return [...notes];
  }
}

type NoteRoute =
  | {kind: 'delete'; id: string}
  | {kind: 'handoff'; id: string}
  | {kind: 'supersede'; id: string}
  | {kind: 'withdraw'; id: string}
  | {kind: 'complete'; id: string}
  | {kind: 'reopen'; id: string};

function decodeId(raw: string): string {
  // urlPath 已经过整体解码，这里再解码一次只为兼容被双重编码的 id；
  // 失败时退回原文，不让非法编码抛到 500。
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function matchNoteRoute(urlPath: string): NoteRoute | null {
  const sub = /^\/api\/feedback\/(.+)\/(handoff|supersede|withdraw|complete|reopen)$/.exec(urlPath);
  if (sub) {
    const kind = sub[2] as 'handoff' | 'supersede' | 'withdraw' | 'complete' | 'reopen';
    return {kind, id: decodeId(sub[1])};
  }
  const plain = /^\/api\/feedback\/(.+)$/.exec(urlPath);
  if (plain) return {kind: 'delete', id: decodeId(plain[1])};
  return null;
}

async function handleNoteRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  state: State,
  log: (msg: string) => void,
  route: NoteRoute,
): Promise<void> {
  const method = req.method ?? 'GET';
  if (route.kind === 'delete') {
    if (method !== 'DELETE') {
      sendJson(res, 405, {error: `不支持的方法：${method}`});
      return;
    }
    await handleDeleteFeedback(res, state, route.id, log);
    return;
  }

  if (method !== 'POST') {
    sendJson(res, 405, {error: `不支持的方法：${method}（${route.kind} 只接受 POST）`});
    return;
  }

  if (route.kind === 'complete' || route.kind === 'reopen') {
    await handleIntentRoute(req, res, state, log, route);
    return;
  }

  const body = await readJsonBody(req);
  if (!body.ok) {
    sendJson(res, body.status, {error: body.message});
    return;
  }
  if (typeof body.value !== 'object' || body.value === null || Array.isArray(body.value)) {
    sendJson(res, 400, {error: '请求体必须是 JSON 对象'});
    return;
  }
  const payload = body.value as Record<string, unknown>;
  // 字段出现即须为非负安全整数：显式 null 不是「省略」，按值域无效拒绝。
  if (
    'expectedRevision' in payload &&
    !(
      typeof payload.expectedRevision === 'number' &&
      Number.isSafeInteger(payload.expectedRevision) &&
      payload.expectedRevision >= 0
    )
  ) {
    sendJson(res, 400, {error: 'expectedRevision 必须是非负安全整数'});
    return;
  }
  const expectedRevision =
    typeof payload.expectedRevision === 'number' ? payload.expectedRevision : undefined;

  try {
    let updated: Note | null = null;
    const outcome = await mutateNotes(
      state.paths,
      {getCompositionFps: () => compositionFps(state.compositions), getJsxManifest: () => state.jsxManifest},
      (notes) => {
        let result: LedgerResult;
        if (route.kind === 'handoff') {
          const channel = payload.channel;
          // 本批只实现单条显式交接（manual）；copy / export 属批量与复制提案，值域无效。
          if (channel !== 'manual') {
            throw new ApiError(400, 'channel 只能是 manual（本批只支持单条显式交接）');
          }
          result = handoffNote(notes, route.id, {channel, now: state.now(), expectedRevision});
        } else if (route.kind === 'supersede') {
          if (typeof payload.by !== 'string' || payload.by.length === 0) {
            throw new ApiError(400, 'by 必须是非空的接替意见 ID');
          }
          result = supersedeNote(notes, route.id, {
            by: payload.by,
            now: state.now(),
            expectedRevision,
          });
        } else {
          result = withdrawNote(notes, route.id, {now: state.now(), expectedRevision});
        }
        if (!result.ok) {
          throw new ApiError(result.status, result.message, result.code);
        }
        updated = result.note;
        return result.notes;
      },
    );
    applyHealState(state, outcome.healed, log);
    sendJson(res, 200, updated as unknown as Note);
  } catch (err) {
    if (err instanceof ApiError) {
      sendJson(res, err.status, {error: err.message, ...(err.code ? {code: err.code} : {})});
      return;
    }
    if (err instanceof LegacyFeedbackError) {
      sendJson(res, 500, {error: err.message});
      return;
    }
    throw err;
  }
}

/**
 * 专用意图端点：Agent 完成回执 / 审阅者手动重开。
 *
 * 与普通 `POST /api/feedback` 明确区分：这两条路径**直接写状态**，
 * 不经通用状态机（`STATUS_TRANSITIONS` 保持原样），并强制 `expectedRevision`。
 */
async function handleIntentRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  state: State,
  log: (msg: string) => void,
  route: {kind: 'complete' | 'reopen'; id: string},
): Promise<void> {
  const body = await readJsonBody(req);
  if (!body.ok) {
    sendJson(res, body.status, {error: body.message});
    return;
  }

  const parsed = route.kind === 'complete' ? parseCompleteInput(body.value) : parseReopenInput(body.value);
  if (!parsed.ok) {
    sendJson(res, parsed.status, {error: parsed.message, ...(parsed.code ? {code: parsed.code} : {})});
    return;
  }

  try {
    let updated: Note | null = null;
    const outcome = await mutateNotes(
      state.paths,
      {getCompositionFps: () => compositionFps(state.compositions), getJsxManifest: () => state.jsxManifest},
      (notes) => {
        const result =
          route.kind === 'complete'
            ? completeNote(notes, route.id, {
                expectedRevision: (parsed.value as {expectedRevision: number}).expectedRevision,
                summary: (parsed.value as {summary: string}).summary,
                verification: (parsed.value as {verification: string | null}).verification,
                now: state.now(),
              })
            : reopenNote(notes, route.id, {
                expectedRevision: (parsed.value as {expectedRevision: number}).expectedRevision,
                reason: (parsed.value as {reason: string | null}).reason,
                now: state.now(),
              });
        if (!result.ok) {
          throw new ApiError(result.status, result.message, result.code);
        }
        updated = result.note;
        return result.notes;
      },
    );
    applyHealState(state, outcome.healed, log);
    sendJson(res, 200, updated as unknown as Note);
  } catch (err) {
    if (err instanceof ApiError) {
      sendJson(res, err.status, {error: err.message, ...(err.code ? {code: err.code} : {})});
      return;
    }
    if (err instanceof LegacyFeedbackError) {
      sendJson(res, 500, {error: err.message});
      return;
    }
    throw err;
  }
}

function applyHealState(state: State, healed: boolean, log: (msg: string) => void): void {  if (healed) {
    state.warnings = state.warnings.filter((w) => w.code !== 'md-heal-failed');
  } else {
    state.warnings = [
      ...state.warnings.filter((w) => w.code !== 'md-heal-failed'),
      {code: 'md-heal-failed', compositionId: null},
    ];
    log('feedback.md 写入失败，已记录；下次 GET 会重试自愈');
  }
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
      {getCompositionFps: () => compositionFps(state.compositions), getJsxManifest: () => state.jsxManifest},
      (notes) => {
        const applied = applyNoteInput(parsed.value, {
          existing: notes,
          compositions: state.compositions,
          now: state.now,
          newId: newNoteId,
          jsxManifest: state.jsxManifest,
        });
        if (!applied.ok) {
          throw new ApiError(applied.status, applied.message, applied.code);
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
      sendJson(res, err.status, {error: err.message, ...(err.code ? {code: err.code} : {})});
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
  let removed: Note | null = null;
  try {
    const outcome = await mutateNotes(
      state.paths,
      {getCompositionFps: () => compositionFps(state.compositions), getJsxManifest: () => state.jsxManifest},
      (notes) => {
        const result = deleteNote(notes, id);
        if (!result.ok) {
          if (result.status === 404) throw new ApiError(404, result.message);
          throw new ApiError(result.status, result.message, result.code);
        }
        removed = result.removed;
        return result.notes;
      },
    );
    applyHealState(state, outcome.healed, log);
  } catch (err) {
    if (err instanceof ApiError) {
      sendJson(res, err.status, {error: err.message, ...(err.code ? {code: err.code} : {})});
      return;
    }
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
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * 浏览器刷新入口（`GET /` 或 `GET /index.html`）时按需校验源码哈希：
 * - 源码未变（目标缓存目录与当前 `state.bundleDir` 一致且完整）：零重建直接返回。
 * - 源码已变：执行一次 `buildBundle`（合并并发请求），成功后原子切换 `bundleDir`
 *   与 `jsxManifest` 并刷新 `feedback.md`；失败时保留上次可用预览并挂 `rebuild-failed` warning。
 */
async function ensureFreshBundle(state: State, log: (msg: string) => void): Promise<void> {
  if (state.rebuilding) {
    await state.rebuilding;
    return;
  }

  const expectedDir = bundleCacheDir(state.project);
  if (expectedDir === state.bundleDir && isCompleteBundle(state.bundleDir)) {
    state.warnings = state.warnings.filter((w) => w.code !== 'rebuild-failed');
    return;
  }

  const run = (async () => {
    log('检测到源码变动，重新打包 …');
    try {
      const built = await buildBundle(state.project, {
        onProgress: (p) => log(`打包 ${p}%`),
      });
      state.bundleDir = built.outDir;
      state.jsxManifest = readManifest(path.join(built.outDir, JSX_MANIFEST_FILENAME));
      state.warnings = state.warnings.filter((w) => w.code !== 'rebuild-failed');
      await refreshProjection(state, log);
      log(
        built.cached
          ? `命中缓存：${built.outDir}`
          : `重新打包完成 ${built.elapsedMs}ms → ${built.outDir}`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      state.warnings = [
        ...state.warnings.filter((w) => w.code !== 'rebuild-failed'),
        {code: 'rebuild-failed', compositionId: null, message},
      ];
      log(`重新打包失败（保留上次可用预览）：${message}`);
    }
  })();

  state.rebuilding = run;
  try {
    await run;
  } finally {
    if (state.rebuilding === run) state.rebuilding = null;
  }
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
    getCompositionFps: () => compositionFps(state.compositions),
    getJsxManifest: () => state.jsxManifest,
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

/** `/api/meta` 的 warnings：运行时 warnings（去重）。 */
function mergedWarnings(state: State): Array<{code: string; compositionId: string | null; message?: string}> {
  const out: Array<{code: string; compositionId: string | null; message?: string}> = [];
  for (const warning of state.warnings) {
    if (!out.some((w) => w.code === warning.code && w.compositionId === warning.compositionId)) {
      out.push(warning);
    }
  }
  return out;
}

type ParsedCompositions =
  | {ok: true; list: CompositionInfo[]}
  | {ok: false; message: string};

function parseCompositions(value: unknown): ParsedCompositions {
  if (!Array.isArray(value)) return {ok: false, message: '请求体必须是 CompositionInfo 数组'};
  const list: CompositionInfo[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) {
      return {ok: false, message: '请求体必须是 CompositionInfo 数组'};
    }
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== 'string' || raw.id.length === 0) {
      return {ok: false, message: '请求体必须是 CompositionInfo 数组'};
    }
    if (typeof raw.fps !== 'number' || typeof raw.durationInFrames !== 'number') {
      return {ok: false, message: '请求体必须是 CompositionInfo 数组'};
    }
    // 尺寸非法 → 整批拒绝（客户端过滤 + 服务端拒绝的双向防线）。
    if (!isValidCompositionSize(raw.width, raw.height)) {
      return {
        ok: false,
        message: `合成尺寸非法：${raw.id}（必须为正的整数有限数）`,
      };
    }
    list.push({
      id: raw.id,
      width: raw.width as number,
      height: raw.height as number,
      fps: raw.fps,
      durationInFrames: raw.durationInFrames,
      folderName: typeof raw.folderName === 'string' ? raw.folderName : null,
      defaultProps:
        typeof raw.defaultProps === 'object' && raw.defaultProps !== null
          ? (raw.defaultProps as Record<string, unknown>)
          : undefined,
    });
  }
  return {ok: true, list};
}

/**
 * MD 投影需要的合成 fps 表：合成注册顺序 → fps。
 *
 * 合成元数据由浏览器收割后 `PUT /api/compositions` 回传；尚未注册时返回空表，
 * MD 的 fps 兜底链（`compositionFps` → `defaultFps` → 30）继续生效。
 */
function compositionFps(compositions: readonly CompositionInfo[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const composition of compositions) {
    if (typeof composition.fps === 'number' && composition.fps > 0) {
      out[composition.id] = composition.fps;
    }
  }
  return out;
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
