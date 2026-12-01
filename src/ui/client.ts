/** 工作台前端与服务的通信层：类型化 fetch 封装（R6 / §9）。
 *
 * 写请求自动带同源 `Origin`（浏览器同源 fetch 本来就会带，这里不覆盖，
 * 只在缺少时显式补上当前 origin，便于某些测试环境）。
 */

import type {
  CompositionInfo,
  FeedbackView,
  HandoffChannel,
  Note,
  NoteInput,
  FeedbackResponse,
  MetaResponse,
} from '../shared/types.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import type {Timeline} from '../shared/frame-anchor.ts';

export type TimelineSource = 'file' | 'none' | 'invalid';
export type TimelineBinding = 'pending' | 'ok' | 'partial' | 'error';

export type TimelineWarning = {
  code: string;
  compositionId: string | null;
  message?: string;
};

export type MetaPayload = MetaResponse & {
  timelines: Record<string, Timeline | null>;
  timelineSource: Record<string, TimelineSource>;
  timelineErrors: Record<string, string[]>;
  warnings: TimelineWarning[];
  timelineBinding: TimelineBinding;
};

export type HealthPayload = {
  ok: boolean;
  timeline: {structural: 'ok' | 'error'; binding: TimelineBinding};
};

export class ApiError extends Error {
  readonly status: number;
  readonly issues: Array<{path: string; message: string}>;
  constructor(status: number, message: string, issues: Array<{path: string; message: string}> = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.issues = issues;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const res = await fetch(path, {...init, headers});
  const text = await res.text();
  let payload: unknown = null;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    const record = (payload ?? {}) as {error?: string; issues?: Array<{path: string; message: string}>};
    throw new ApiError(res.status, record.error ?? `HTTP ${res.status}`, record.issues ?? []);
  }
  return payload as T;
}

export function getMeta(): Promise<MetaPayload> {
  return request<MetaPayload>('/api/meta');
}

export function getHealth(): Promise<HealthPayload> {
  return request<HealthPayload>('/api/health');
}

/**
 * 构建期生成的 JSX 定义 manifest（可信来源）。
 *
 * 失败时**不抛错**：精度是附加能力，拿不到就降级为容器锚点，不影响浏览与标注。
 */
export async function getJsxManifest(): Promise<JsxManifest | null> {
  try {
    return await request<JsxManifest>('/api/jsx-manifest');
  } catch {
    return null;
  }
}

export function getFeedback(view: FeedbackView = 'all'): Promise<FeedbackResponse> {
  const query = view === 'all' ? '' : `?view=${view}`;
  return request<FeedbackResponse>(`/api/feedback${query}`);
}

export function createNote(input: NoteInput): Promise<Note> {
  return request<Note>('/api/feedback', {method: 'POST', body: JSON.stringify(input)});
}

export function updateNote(input: NoteInput): Promise<Note> {
  return request<Note>('/api/feedback', {method: 'POST', body: JSON.stringify(input)});
}

export function deleteNote(id: string): Promise<{ok: boolean; id: string}> {
  return request<{ok: boolean; id: string}>(`/api/feedback/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** 显式交接（单条，manual）。读取列表、生成 MD、复制文本都不记交接。 */
export function handoffNote(
  id: string,
  expectedRevision?: number,
  channel: HandoffChannel = 'manual',
): Promise<Note> {
  return request<Note>(`/api/feedback/${encodeURIComponent(id)}/handoff`, {
    method: 'POST',
    body: JSON.stringify(withRevision({channel}, expectedRevision)),
  });
}

export function withdrawNote(id: string, expectedRevision?: number): Promise<Note> {
  return request<Note>(`/api/feedback/${encodeURIComponent(id)}/withdraw`, {
    method: 'POST',
    body: JSON.stringify(withRevision({}, expectedRevision)),
  });
}

export function supersedeNote(id: string, by: string, expectedRevision?: number): Promise<Note> {
  return request<Note>(`/api/feedback/${encodeURIComponent(id)}/supersede`, {
    method: 'POST',
    body: JSON.stringify(withRevision({by}, expectedRevision)),
  });
}

/** Agent 完成回执（专用端点，强制 expectedRevision；不以交接或定位为前提）。 */
export function completeNote(
  id: string,
  expectedRevision: number,
  summary: string,
  verification?: string | null,
): Promise<Note> {
  const body: Record<string, unknown> = {expectedRevision, summary};
  if (verification !== undefined) body.verification = verification;
  return request<Note>(`/api/feedback/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** 审阅者手动重开（只做 fixed → open，保留回执与历史）。 */
export function reopenNote(id: string, expectedRevision: number, reason?: string): Promise<Note> {
  const body: Record<string, unknown> = {expectedRevision};
  if (reason !== undefined) body.reason = reason;
  return request<Note>(`/api/feedback/${encodeURIComponent(id)}/reopen`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** 旧记录没有 revision 字段时按 0 处理，与 `validateNote` 的缺省语义一致。 */
export function revisionOf(note: {revision?: number}): number {
  return typeof note.revision === 'number' ? note.revision : 0;
}

function withRevision<T extends Record<string, unknown>>(
  body: T,
  expectedRevision: number | undefined,
): T & {expectedRevision?: number} {
  return expectedRevision === undefined ? body : {...body, expectedRevision};
}

export function getHandoffMarkdown(): Promise<string> {
  return fetch('/api/feedback/handoff.md').then(async (res) => {
    const text = await res.text();
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        message = (JSON.parse(text) as {error?: string}).error ?? message;
      } catch {
        // 保持默认
      }
      throw new ApiError(res.status, message);
    }
    return text;
  });
}

export function registerCompositions(
  compositions: CompositionInfo[],
): Promise<{
  ok: boolean;
  timelines: Record<string, Timeline | null>;
  timelineSource: Record<string, TimelineSource>;
  timelineErrors: Record<string, string[]>;
  warnings: TimelineWarning[];
  timelineBinding: TimelineBinding;
}> {
  return request('/api/compositions', {
    method: 'PUT',
    body: JSON.stringify(compositions),
  });
}
