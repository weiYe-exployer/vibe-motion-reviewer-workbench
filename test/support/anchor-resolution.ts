/** 「意见两态 + 定义级定位」红测的宽容读取层。
 *
 * 为什么需要它：
 * - 本功能尚未实现，纯函数名与结果字段形态以实现回执为准；测试只断言**语义**
 *   （能否确认当前定义、是否判为内容变化、是否有当前行号、是否允许跳转），
 *   不绑定 `status` 的枚举拼写。
 * - 所有产品导出都用**动态 import** 读取：静态 import 缺失的命名导出会让整个
 *   测试文件在链接期报错，掩盖「功能尚未实现」这一事实。这里改为先断言
 *   「函数存在」，失败信息直接写明缺哪个能力。
 *
 * 契约来源：[协调裁决](../doc/feedback-resolution-and-anchors.md#协调裁决以本条为准解决实现设计-15-与测试设计-9-的未定项)
 * 与[实现设计 §5.3/§5.6](../doc/feedback-resolution-and-anchors-design.md)。
 */

import assert from 'node:assert/strict';
import {scanFile} from '../../src/server/jsx-manifest.ts';
import type {JsxManifest} from '../../src/shared/jsx-manifest.ts';
import type {JsxAnchor} from '../../src/shared/types.ts';

/** v1 manifest 定义的字段集合（结构指纹上线前）。 */
const V1_KEYS = new Set(['file', 'tagName', 'start', 'end', 'sourceSha256']);

/** 扫描一段源码文本，返回 manifest（键与实现一致）。
 *
 * 不合成任何身份字段：manifest 由**产品扫描器**产出，实现新增的结构键
 * （contentKey / contextKey / 稳定标识等）原样带出。版本号按「定义里是否
 * 出现 v1 之外的键」推断，避免测试倒抄实现字段名。 */
export function scan(code: string, file = 'src/Anchors.tsx'): JsxManifest {
  const definitions: Record<string, any> = {};
  scanFile(code, file, definitions);
  const extended = Object.values(definitions).some((def: any) =>
    Object.keys(def).some((key) => !V1_KEYS.has(key)),
  );
  return {version: extended ? 2 : 1, definitions} as unknown as JsxManifest;
}

/** 取某个定义在源码里的原始切片（按 1-based 行列换算偏移）。 */
export function sliceOf(code: string, def: {start: {line: number; column: number}; end: {line: number; column: number}}): string {
  const lines = code.split('\n');
  const offset = (p: {line: number; column: number}) => {
    let acc = 0;
    for (let i = 0; i < p.line - 1; i++) acc += lines[i].length + 1;
    return acc + (p.column - 1);
  };
  return code.slice(offset(def.start), offset(def.end));
}

/** 找出源码里包含给定标记（如 `data-review-id="x"`）的那个定义。 */
export function definitionContaining(
  manifest: JsxManifest,
  code: string,
  needle: string,
): {definitionId: string; def: any} {
  for (const [definitionId, def] of Object.entries(manifest.definitions)) {
    if (sliceOf(code, def as any).includes(needle)) return {definitionId, def};
  }
  throw new Error(`manifest 里没有包含 ${needle} 的定义`);
}

/** 由 manifest 组装一个「已存锚点」（等价于点选落盘时的形态）。 */
export async function storedAnchor(
  manifest: JsxManifest,
  definitionId: string,
  instance: JsxAnchor['instance'] = null,
): Promise<JsxAnchor> {
  const {buildJsxAnchor} = await import('../../src/shared/jsx-manifest.ts');
  const anchor = buildJsxAnchor({manifest, definitionId, instance});
  assert.ok(anchor, `buildJsxAnchor 未能为 ${definitionId} 组装锚点`);
  return anchor;
}

/** 去掉结构键，模拟「上线结构指纹之前的旧锚点」。 */
export function stripStructuralKeys(anchor: JsxAnchor): JsxAnchor {
  const clone = JSON.parse(JSON.stringify(anchor)) as Record<string, unknown>;
  // 旧锚（上线结构/作用域指纹之前）不带任何范围证据键。新增的 scopeKey /
  // sameScopeCandidates 尚未实现，删除不存在的键是安全的；一旦实现落地，
  // 旧锚模拟仍应把它们一并去掉，才符合裁决 I 的「旧锚缺该证据」。
  for (const key of [
    'contentKey',
    'contextKey',
    'stableId',
    'elementId',
    'scopeKey',
    'sameScopeCandidates',
  ]) {
    delete clone[key];
  }
  return clone as unknown as JsxAnchor;
}

/**
 * 断言「只作信息展示」：不得跳转/复制，但也不得判成内容变化。
 *
 * 用于裁决 I 的旧锚精准命中（同键 + 同字节 + 全表唯一 + 同文件）：可以说明
 * 「定义可定位」，但缺作用域证据，不得作为当前定位或可跳转目标。
 */
export function assertInfoOnly(v: ResolutionView, label: string): void {
  assert.notEqual(v.jump, 'allowed', `${label}：旧锚精准命中不得允许跳转/复制（status=${v.status}）`);
  assert.equal(v.contentChanged, false, `${label}：内容未变不得报成内容修改（status=${v.status}）`);
}

/** 断言「未被误报源码已变」：状态不得是 unresolved，也不得判内容变化。 */
export function assertNotSourceChanged(v: ResolutionView, label: string): void {
  assert.notEqual(v.status, 'unresolved', `${label}：不得因无关变化被误报「源码已变」`);
  assert.equal(v.contentChanged, false, `${label}：不得判成内容修改（status=${v.status}）`);
}

// ---------------------------------------------------------------- 解析器装载

export type ResolutionView = {
  raw: unknown;
  status: string;
  /** 当前定义能否被唯一确认（可显示当前文件与行号）。 */
  resolved: boolean;
  /** 是否判定为「定义内容已变化」。 */
  contentChanged: boolean;
  /** 是否给出当前文件/行号。 */
  hasCurrent: boolean;
  /** 跳转是否可用。 */
  jump: 'allowed' | 'disabled' | 'unknown';
  candidates: number | null;
  /** 实例线索是否不足以确认实例（`instance.ambiguous`）；实现未给出时为 null。 */
  instanceAmbiguous: boolean | null;
};

type ResolveFn = (...args: any[]) => any;

/**
 * 读取解析能力。实现设计把入口放在 `src/shared/jsx-manifest.ts`
 * （`resolveAnchor` / `resolveDefinition`），这里接受几个等价命名。
 */
export async function loadResolver(): Promise<ResolveFn> {
  const mod = (await import('../../src/shared/jsx-manifest.ts')) as Record<string, unknown>;
  const fn =
    (mod.resolveAnchor as ResolveFn | undefined) ??
    (mod.resolveJsxAnchor as ResolveFn | undefined) ??
    (mod.resolveDefinition as ResolveFn | undefined);
  assert.equal(
    typeof fn,
    'function',
    '功能尚未实现：src/shared/jsx-manifest.ts 没有导出定义级解析入口（resolveAnchor / resolveDefinition）',
  );
  return fn as ResolveFn;
}

/** 用宽容的输入形态调用解析器：对象参数优先，其次位置参数。 */
export function resolveStored(
  resolver: ResolveFn,
  anchor: JsxAnchor,
  manifest: JsxManifest | null,
): any {
  const attempts: Array<() => any> = [
    () => resolver({anchor, manifest}),
    () => resolver({stored: anchor, manifest}),
    () => resolver({anchor, currentManifest: manifest}),
    () => resolver(anchor, manifest),
  ];
  for (const attempt of attempts) {
    try {
      const out = attempt();
      if (out !== undefined) return out;
    } catch {
      // 换下一种形态
    }
  }
  throw new Error('解析器不接受 {anchor, manifest} 形态的输入');
}

const SAME = new Set(['exact', 'same', 'unchanged', 'identical']);
const MOVED = new Set(['moved', 'relocated', 'formatted', 'reformatted']);
const CHANGED = new Set(['edited', 'changed', 'modified']);
const UNAVAILABLE = new Set([
  'ambiguous',
  'unresolved',
  'missing',
  'structure-unavailable',
  'build-unavailable',
  'unavailable',
  'not-found',
]);

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 把解析结果归一化成可断言的语义视图（不绑定字段拼写）。 */
export function view(result: any): ResolutionView {
  const def = result?.definition ?? result;
  const status =
    str(def?.status) ?? str(result?.status) ?? str(result?.outcome) ?? str(def?.outcome) ?? '';
  const current =
    result?.current ?? def?.current ?? result?.currentLocation ?? def?.currentLocation ?? null;
  const hasCurrent =
    current !== null &&
    current !== undefined &&
    (typeof current !== 'object' ||
      (typeof (current as any).line === 'number' && (current as any).line > 0));
  const jumpRaw = str(result?.jump) ?? str(def?.jump);
  const candidates =
    typeof result?.candidateCount === 'number'
      ? result.candidateCount
      : typeof def?.candidateCount === 'number'
        ? def.candidateCount
        : null;

  const instanceRaw = result?.instance ?? def?.instance;
  const instanceAmbiguous =
    instanceRaw && typeof instanceRaw === 'object' && typeof instanceRaw.ambiguous === 'boolean'
      ? instanceRaw.ambiguous
      : null;

  const resolved = SAME.has(status) || MOVED.has(status) || CHANGED.has(status);
  const contentChanged = CHANGED.has(status);
  const jump: ResolutionView['jump'] =
    jumpRaw === 'allowed' || jumpRaw === 'disabled'
      ? jumpRaw
      : UNAVAILABLE.has(status) || status === ''
        ? 'disabled'
        : resolved && hasCurrent
          ? 'allowed'
          : 'unknown';

  return {raw: result, status, resolved, contentChanged, hasCurrent, jump, candidates, instanceAmbiguous};
}

/**
 * 断言「实例无法确认」：实现必须把 `instance.ambiguous` 算出来（且为 true），
 * 并且**不得**因此允许跳转 —— 定义可定位不等于实例可定位（验收后裁决 A）。
 */
export function assertInstanceUnconfirmed(v: ResolutionView, label: string): void {
  assert.equal(v.instanceAmbiguous, true, `${label}：应标明实例无法确认（instance.ambiguous）`);
  assert.notEqual(v.jump, 'allowed', `${label}：实例无法确认时不得允许跳转（status=${v.status}）`);
}

/** 断言「不可确认」：没有当前位置、跳转停用。 */
export function assertNotConfirmed(v: ResolutionView, label: string): void {
  assert.equal(v.resolved, false, `${label}：不应被确认为当前定义（status=${v.status}）`);
  assert.equal(v.hasCurrent, false, `${label}：不可确认时不得给出当前行号（status=${v.status}）`);
  assert.notEqual(v.jump, 'allowed', `${label}：不可确认时不得允许跳转（status=${v.status}）`);
}

/** 断言「已确认」：给出当前位置且允许跳转。 */
export function assertConfirmed(v: ResolutionView, label: string): void {
  assert.equal(v.resolved, true, `${label}：应确认当前定义（status=${v.status}）`);
  assert.equal(v.hasCurrent, true, `${label}：确认后应给出当前文件与行号（status=${v.status}）`);
  assert.equal(v.jump, 'allowed', `${label}：确认后应允许跳转（status=${v.status}）`);
}
