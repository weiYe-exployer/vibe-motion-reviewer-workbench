/** HTTP API：请求校验、路由与错误码（R6 / R7 / §9 / 补充 2 §5.4）。
 *
 * 安全：
 * - Host 必须是回环（挡 DNS rebinding）。
 * - 写操作要求 `Origin` 存在，且 authority（host:port）与服务自身一致——
 *   仅 hostname 相同不够，防止同机不同端口的页面伪造写请求。
 */

import type {IncomingMessage, ServerResponse} from 'node:http';
import crypto from 'node:crypto';
import type {Note, NoteInput, CompositionInfo} from '../shared/types.ts';
import {validateNoteInput, validateStatusTransition, isNoteStatus} from '../shared/validate.ts';
import {buildJsxAnchor} from '../shared/jsx-manifest.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import type {Timeline} from '../shared/frame-anchor.ts';
import type {TimelineState} from './timeline.ts';

const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function hostnameOf(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const v = hostHeader.trim();
  if (v.startsWith('[')) {
    const end = v.indexOf(']');
    return end === -1 ? null : v.slice(0, end + 1);
  }
  const idx = v.lastIndexOf(':');
  return idx === -1 ? v : v.slice(0, idx);
}

export function isLoopbackHostname(hostname: string | null): boolean {
  if (!hostname) return false;
  const normalized = hostname.toLowerCase();
  return ALLOWED_HOSTNAMES.has(normalized);
}

/** 服务自身回环 authority：`127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>`。 */
export function acceptedAuthorities(port: number): Set<string> {
  return new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
  ]);
}

export type OriginVerdict = {ok: true} | {ok: false; reason: string};

/** 从 `Host` 头取 `hostname:port`（小写），缺失端口时补 80/443。 */
export function authorityOfHost(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const value = hostHeader.trim().toLowerCase();
  if (value.length === 0) return null;
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    if (end === -1) return null;
    const hostPart = value.slice(0, end + 1);
    const rest = value.slice(end + 1);
    const port = rest.startsWith(':') ? rest.slice(1) : '80';
    return `${hostPart}:${port}`;
  }
  const idx = value.lastIndexOf(':');
  if (idx === -1) return `${value}:80`;
  const hostname = value.slice(0, idx);
  const port = value.slice(idx + 1);
  return port.length > 0 ? `${hostname}:${port}` : `${hostname}:80`;
}

/**
 * 写请求同源校验（审计要求：Host 与 Origin 必须一一对应）。
 *
 * - `Origin` 缺失 → 拒绝（浏览器同源 fetch 会带 Origin）。
 * - 解析失败 / 非 http(s) → 拒绝。
 * - `Origin` 的 authority 必须与**本次请求的 `Host`** 完全一致（含主机名写法与端口），
 *   仅端口相同但 `localhost` ↔ `127.0.0.1` 互换也拒绝。
 * - 该 authority 必须是回环，且端口等于服务实际端口。
 */
export function checkWriteOrigin(
  origin: string | undefined,
  port: number,
  hostHeader?: string,
): OriginVerdict {
  if (!origin) return {ok: false, reason: '写操作缺少 Origin 头'};

  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return {ok: false, reason: `Origin 无法解析：${origin}`};
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return {ok: false, reason: `Origin 协议不受支持：${url.protocol}`};
  }

  const hostname = url.hostname;
  if (!isLoopbackHostname(hostname) && !isLoopbackHostname(`[${hostname}]`)) {
    return {ok: false, reason: `Origin 不是回环地址：${url.hostname}`};
  }

  const originAuthority = url.host.toLowerCase();
  if (!acceptedAuthorities(port).has(originAuthority)) {
    return {
      ok: false,
      reason: `Origin 的 authority 与服务不一致：${originAuthority}（服务端口 ${port}）`,
    };
  }

  const hostAuthority = authorityOfHost(hostHeader);
  if (!hostAuthority) {
    return {ok: false, reason: '写操作缺少 Host 头，无法确认同源'};
  }
  if (hostAuthority !== originAuthority) {
    return {
      ok: false,
      reason: `Host（${hostAuthority}）与 Origin（${originAuthority}）不同源`,
    };
  }
  return {ok: true};
}

export type JsonResponse = {status: number; body: unknown};

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export const MAX_BODY_BYTES = 1024 * 1024;

export type BodyResult =
  | {ok: true; value: unknown}
  | {ok: false; status: number; message: string};

export function readJsonBody(req: IncomingMessage): Promise<BodyResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let tooLarge = false;

    const finish = (result: BodyResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // 只停止累积并标记，不销毁 socket：必须让 413 响应真的发出去（F2）。
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        finish({ok: false, status: 413, message: '请求体过大（上限 1MB）'});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      if (raw.trim() === '') {
        finish({ok: false, status: 400, message: '请求体为空'});
        return;
      }
      try {
        finish({ok: true, value: JSON.parse(raw)});
      } catch (err) {
        finish({ok: false, status: 400, message: `JSON 解析失败：${(err as Error).message}`});
      }
    });
    req.on('aborted', () => {
      finish({ok: false, status: 400, message: '客户端中断了请求'});
    });
    req.on('error', (err) => {
      finish({ok: false, status: 400, message: `读取请求体失败：${err.message}`});
    });
  });
}

export type NoteService = {
  list: () => Promise<{notes: Note[]; healed: boolean}>;
  create: (input: NoteInput) => Promise<Note>;
  remove: (id: string) => Promise<boolean>;
};

export type FeedbackApplyContext = {
  existing: readonly Note[];
  /** 当前合成元数据；未注册时为空数组。 */
  compositions: readonly CompositionInfo[];
  timelines: (compositionId: string) => Timeline | null;
  /**
   * 时间轴绑定状态（审计要求）：有表但该合成尚未绑定 / 绑定无效时，
   * 新建意见必须显式拒绝，不得静默按普通镜头信息写入。
   */
  timelineStatus?: (compositionId: string) => {
    /** 是否存在该合成的时间轴桶（`file` / `invalid`）。 */
    hasBucket: boolean;
    /** 绑定校验是否已就绪（已收到合成元数据并校验过）。 */
    binding: 'pending' | 'ok' | 'partial' | 'error';
    /** 该合成桶是否无效。 */
    invalid: boolean;
    /** 无效原因，用于错误信息。 */
    errors?: string[];
  };
  /**
   * 可信 JSX manifest（构建期生成）。服务端**只**用它解析客户端提交的
   * `jsxAnchorInput.definitionId`；客户端声称的文件/范围/源码片段一律不采信。
   */
  jsxManifest?: JsxManifest | null;
  now: () => string;
  newId: () => string;
};

export type ApplyResult =
  | {ok: true; notes: Note[]; note: Note}
  | {ok: false; status: number; message: string};

/**
 * 把一次 POST 应用到 notes 上（纯计算，不做 IO）。
 *
 * - 新建（无 id 或未知 id）：`status` 恒为 `open`（忽略请求体里的 status），
 *   `verifiedAt=null`，`createdAt=updatedAt=now`。
 * - 更新（已存在 id）：**保留已存 `createdAt` 与原 `frameAnchor`**，
 *   只允许改 text/severity/category/agentReply/status；锚点不被偷偷改写。
 * - 越界校验只针对**新锚定**（新建或显式采纳）；历史意见因时长变更越界仍可编辑与关闭。
 */
export function applyNoteInput(
  input: NoteInput,
  ctx: FeedbackApplyContext,
): ApplyResult {
  const existingIndex = input.id
    ? ctx.existing.findIndex((n) => n.id === input.id)
    : -1;

  if (existingIndex === -1) {
    const anchorCheck = checkNewAnchor(input, ctx);
    if (!anchorCheck.ok) return anchorCheck;

    const now = ctx.now();
    const note: Note = {
      id: input.id ?? ctx.newId(),
      status: 'open',
      createdAt: now,
      updatedAt: now,
      compositionId: input.compositionId,
      frameAnchor: input.frameAnchor,
      fingerprint: resolveFingerprintJsxAnchor(input, ctx),
      category: input.category,
      text: input.text,
      severity: input.severity,
      agentReply: input.agentReply ?? null,
      verifiedAt: null,
    };
    return {ok: true, notes: [...ctx.existing, note], note};
  }

  const previous = ctx.existing[existingIndex];
  const targetStatus = input.status ?? previous.status;
  if (!isNoteStatus(targetStatus)) {
    return {ok: false, status: 400, message: `未知状态：${String(targetStatus)}`};
  }
  const transition = validateStatusTransition(previous.status, targetStatus);
  if (!transition.ok) {
    return {
      ok: false,
      status: 400,
      message: transition.issues.map((i) => i.message).join('；'),
    };
  }

  const now = ctx.now();
  const updated: Note = {
    ...previous,
    status: targetStatus,
    updatedAt: now,
    category: input.category,
    text: input.text,
    severity: input.severity,
    agentReply: input.agentReply ?? previous.agentReply,
    verifiedAt: targetStatus === 'verified' ? previous.verifiedAt ?? now : null,
    // 编辑不重算精确锚点：锚点代表「当初指的是哪个 JSX」，改文案不该漂移。
    // 若请求显式带了新的 jsxAnchorInput，也只在原指纹本来就存在时替换。
    fingerprint: mergeFingerprintOnUpdate(previous, input, ctx),
  };

  const notes = [...ctx.existing];
  notes[existingIndex] = updated;
  return {ok: true, notes, note: updated};
}

/**
 * 新建时：用**可信 manifest** 解析客户端提交的定义引用，产出完整 `jsxAnchor`。
 *
 * 客户端只送 `definitionId` + 实例；文件/范围/源码哈希全部来自 manifest。
 * 解析失败 → 保持 `jsxAnchor: null`（降级为容器锚点），**绝不伪造**。
 */
function resolveFingerprintJsxAnchor(
  input: NoteInput,
  ctx: FeedbackApplyContext,
): Note['fingerprint'] {
  const fp = input.fingerprint;
  if (!fp) return null;
  const request = input.jsxAnchorInput;
  if (!request) {
    // 客户端没送定义引用：保留指纹里已有的（若有），否则 null。
    return fp;
  }
  const anchor = buildJsxAnchor({
    manifest: ctx.jsxManifest ?? null,
    definitionId: request.definitionId,
    instance: request.instance ?? null,
  });
  return {...fp, jsxAnchor: anchor};
}

/**
 * 编辑时：默认**原样保留**已存锚点（不因改文案而漂移）。
 *
 * 只有请求显式带了 `jsxAnchorInput` 且能被 manifest 解析时，才替换锚点；
 * 解析失败保留旧值，不把「解析不到」写成 null（避免丢精度）。
 */
function mergeFingerprintOnUpdate(
  previous: Note,
  input: NoteInput,
  ctx: FeedbackApplyContext,
): Note['fingerprint'] {
  const fp = input.fingerprint;
  if (!fp) return null;
  const request = input.jsxAnchorInput;
  if (!request) return fp;

  const anchor = buildJsxAnchor({
    manifest: ctx.jsxManifest ?? null,
    definitionId: request.definitionId,
    instance: request.instance ?? null,
  });
  if (!anchor) {
    // 解析不到：保留 previous 里的锚点（如果这条 note 原本有指纹）。
    const previousAnchor = previous.fingerprint?.jsxAnchor ?? null;
    return {...fp, jsxAnchor: previousAnchor};
  }
  return {...fp, jsxAnchor: anchor};
}

/**
 * 新建意见的锚定校验（审计修订）。
 *
 * 1. 合成元数据已注册时：绝对帧必须在 `[0, durationInFrames)` 内。
 * 2. 该合成**存在时间轴桶**时：
 *    - 绑定状态为 `pending`（浏览器还没回传合成元数据）→ 拒绝，显式提示未就绪；
 *    - 桶被判定 `invalid` → 拒绝，带出具体校验错误。
 * 3. 绑定有效时：锚值必须与有效表一致——
 *    - `shotId` 必须是表里的真实镜头（不得凭空捏造，也不得用合成级哨兵冒充镜头）；
 *    - `absoluteFrame` 必须落在该镜头的半开区间内；
 *    - `shotRelativeFrame` 必须等于 `absoluteFrame - shot.start`；
 *    - `actId` 若非 null 必须存在于表内，`actRelativeFrame` 必须与幕起点一致。
 * 4. 无表 / 该合成无桶：允许合成级锚定（`shotId === compositionId`），只校验帧范围。
 *
 * 历史意见的更新不经过本函数，因此时长变更导致的越界仍可编辑与关闭。
 */
function checkNewAnchor(
  input: NoteInput,
  ctx: FeedbackApplyContext,
): {ok: true} | {ok: false; status: number; message: string} {
  const {absoluteFrame, shotId, shotRelativeFrame, actId, actRelativeFrame} =
    input.frameAnchor;
  const compositionId = input.compositionId;

  const composition = ctx.compositions.find((c) => c.id === compositionId);
  if (composition && (absoluteFrame < 0 || absoluteFrame >= composition.durationInFrames)) {
    return {
      ok: false,
      status: 400,
      message: `帧号越界：${absoluteFrame} 不在 [0, ${composition.durationInFrames}) 内（合成 ${compositionId}）`,
    };
  }

  const status = ctx.timelineStatus?.(compositionId);
  if (!status || !status.hasBucket) {
    // 无表：只允许合成级锚定，不假装知道镜头。
    if (status?.invalid) {
      return {
        ok: false,
        status: 409,
        message: `合成 ${compositionId} 的时间轴无效，无法新建意见：${(status.errors ?? []).join('；')}`,
      };
    }
    return {ok: true};
  }

  if (status.invalid) {
    return {
      ok: false,
      status: 409,
      message: `合成 ${compositionId} 的时间轴绑定无效，无法新建意见：${(status.errors ?? []).join('；')}`,
    };
  }

  if (status.binding === 'pending') {
    return {
      ok: false,
      status: 409,
      message: `合成 ${compositionId} 的时间轴尚未完成绑定校验（等待合成元数据），暂不能新建意见`,
    };
  }

  const table = ctx.timelines(compositionId);
  if (!table) {
    return {
      ok: false,
      status: 409,
      message: `合成 ${compositionId} 的时间轴不可用，暂不能新建意见`,
    };
  }

  const shot = table.shots.find((s) => s.shotId === shotId);
  if (!shot) {
    return {
      ok: false,
      status: 400,
      message: `锚点镜头 ${shotId} 不在 ${compositionId} 的时间轴中（可用：${table.shots
        .map((s) => s.shotId)
        .join(' / ')}）`,
    };
  }

  if (absoluteFrame < shot.start || absoluteFrame >= shot.start + shot.durationInFrames) {
    return {
      ok: false,
      status: 400,
      message: `绝对帧 ${absoluteFrame} 不在镜头 ${shotId} 的区间 [${shot.start}, ${
        shot.start + shot.durationInFrames
      }) 内`,
    };
  }

  const expectedRelative = absoluteFrame - shot.start;
  if (shotRelativeFrame !== expectedRelative) {
    return {
      ok: false,
      status: 400,
      message: `镜头内相对帧与时间轴不一致：收到 ${shotRelativeFrame}，应为 ${expectedRelative}`,
    };
  }

  if (actId !== null) {
    const act = table.acts.find((a) => a.actId === actId);
    if (!act) {
      return {
        ok: false,
        status: 400,
        message: `幕 ${actId} 不在 ${compositionId} 的时间轴中`,
      };
    }
    const expectedActRelative = absoluteFrame - act.start;
    if (actRelativeFrame !== expectedActRelative) {
      return {
        ok: false,
        status: 400,
        message: `幕内相对帧与时间轴不一致：收到 ${actRelativeFrame}，应为 ${expectedActRelative}`,
      };
    }
  }

  return {ok: true};
}

export function parseNoteInput(body: unknown): {ok: true; value: NoteInput} | {ok: false; status: number; message: string; issues: Array<{path: string; message: string}>} {
  const result = validateNoteInput(body);
  if (!result.ok) {
    return {
      ok: false,
      status: 400,
      message: '请求字段校验失败',
      issues: result.issues,
    };
  }
  return {ok: true, value: result.value};
}

export function newNoteId(): string {
  return crypto.randomUUID();
}

export function timelineMeta(state: TimelineState): {
  timelines: Record<string, Timeline | null>;
  timelineSource: Record<string, string>;
  timelineErrors: Record<string, string[]>;
  warnings: TimelineState['warnings'];
  timelineBinding: TimelineState['binding'];
} {
  const timelines: Record<string, Timeline | null> = {};
  for (const [id, source] of Object.entries(state.source)) {
    timelines[id] = source === 'file' ? state.buckets[id] ?? null : null;
  }
  return {
    timelines,
    timelineSource: {...state.source},
    timelineErrors: {...state.errors},
    warnings: state.warnings,
    timelineBinding: state.binding,
  };
}
