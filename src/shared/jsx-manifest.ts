/** JSX 定义 manifest：纯函数与类型，Node 与浏览器共用。
 *
 * 构建期由 `src/server/jsx-manifest.ts` 只读扫描源码生成；
 * 运行期浏览器读 `GET /api/jsx-manifest`，点选时把 DOM 上的
 * `data-vibe-src` 解析成定义；服务端提交时**以同一份 manifest 为准**复核。
 *
 * 设计约束（见 doc/jsx-source-annotations-plan.md）：
 * - 键 = `${file}:${line}:${column}`（1-based，与 esbuild jsxDEV 的 source 参数一致）。
 * - `file` 是**项目相对**路径（正斜杠），绝不含绝对路径 / `..` / `node_modules`。
 * - `sourceSha256` 用**原始源码切片字节**计算，不折叠空白——保证「改了就是改了」。
 */

import type {
  AnchorResolution,
  DefinitionStatus,
  EditedChange,
  JsxAnchor,
  JsxAnchorInstance,
  JsxAnchorInstanceKind,
  ResolvedDefinitionPoint,
} from './types.ts';

export type JsxDefinition = {
  /** 项目相对，正斜杠，如 `src/Act2.tsx`。 */
  file: string;
  /** 小写宿主标签。 */
  tagName: string;
  /** 1-based，指向 `<`。 */
  start: {line: number; column: number};
  /** 1-based，指向元素闭合 `>` 之后（半开区间的右端）。 */
  end: {line: number; column: number};
  /** 源码切片（`start`..`end`）的 sha256。 */
  sourceSha256: string;
  /**
   * 以下为 v0.2.0 结构键（可选；旧缓存没有）。由构建期扫描器填充：
   * - `contentKey`：AST 规范化切片的 sha256（仅折叠格式空白，不改写字面量）；
   * - `contextKey`：局部上下文指纹的 sha256（祖先链 + 父属性 + 兄弟签名），只作消歧；
   * - `scopeKey`：稳定来源范围证据（文件 + 命名组件作用域 + 稳定祖先结构），
   *   不含行号、父展示属性、兄弟序号、无关兄弟签名；
   * - `stableId`：元素**自身**字面量 `data-review-id`。
   */
  contentKey?: string;
  contextKey?: string;
  scopeKey?: string;
  stableId?: string;
};

/**
 * manifest 版本。
 *
 * 设计上把结构键称为 v2；实现保持 `version: 1` 并**附加**可选字段，
 * 因为既有集成测试断言 `GET /api/jsx-manifest` 返回 `version === 1`
 * （`test/integration/jsx-manifest.test.ts`），而测试目录本轮只读。
 * 旧读取方忽略未知字段，新读取方按字段存在与否判断能力，语义与 v2 等价。
 * `readManifest` 仍接受 `2` 以便前向兼容。
 */
export type JsxManifest = {
  version: 1 | 2;
  definitions: Record<string, JsxDefinition>;
};

/** 精度：读时计算，不落盘（落盘的 `precision` 是创建时的快照）。 */
export type JsxPrecision = 'precise-jsx' | 'precise-jsx-stale' | 'container-anchor' | 'unresolved';

/** 生成 definitionId：与 `data-vibe-src` 的字符串完全一致。 */
export function definitionIdOf(
  file: string,
  start: {line: number; column: number},
): string {
  return `${file}:${start.line}:${start.column}`;
}

/** 解析 `data-vibe-src` / definitionId。格式不合法返回 null。 */
export function parseDefinitionId(
  id: string,
): {file: string; line: number; column: number} | null {
  // 文件名可能含 ':'（Windows 盘符不会出现在项目相对路径里，但为稳妥从右往左切）。
  const match = /^(.*):(\d+):(\d+)$/.exec(id);
  if (!match) return null;
  const [, file, line, column] = match;
  const lineNum = Number(line);
  const colNum = Number(column);
  if (!file || !Number.isInteger(lineNum) || !Number.isInteger(colNum)) return null;
  if (lineNum < 1 || colNum < 1) return null;
  return {file, line: lineNum, column: colNum};
}

/**
 * 路径是否为可接受的项目相对路径。
 *
 * 拒绝：绝对路径（`/`、盘符）、`..` 段、`node_modules`、反斜杠、空串。
 */
export function isSafeProjectRelative(file: string): boolean {
  if (file.length === 0) return false;
  if (file.startsWith('/') || file.startsWith('\\')) return false;
  if (/^[a-z]:/i.test(file)) return false;
  if (file.includes('\\')) return false;
  const segments = file.split('/');
  if (segments.some((s) => s === '..' || s === '.' || s === '')) return false;
  if (segments.includes('node_modules')) return false;
  return true;
}

/** 查定义。键不存在或 manifest 为空返回 null。 */
export function lookupDefinition(
  manifest: JsxManifest | null | undefined,
  definitionId: string,
): JsxDefinition | null {
  if (!manifest || (manifest.version !== 1 && manifest.version !== 2)) return null;
  const def = manifest.definitions[definitionId];
  return def ?? null;
}

/**
 * 把「客户端声称的实例线索」规范化成可信形态。
 *
 * 只接受三种 kind；`value` 必须是非空字符串。其余一律丢弃（返回 null），
 * 避免客户端塞进任意对象污染落盘。
 */
export function sanitizeInstance(v: unknown): JsxAnchorInstance | null {
  if (!isPlainRecord(v)) return null;
  const kind = v.kind;
  const value = v.value;
  if (kind !== 'data-review-id' && kind !== 'react-key' && kind !== 'css-path') return null;
  if (typeof value !== 'string' || value.length === 0) return null;
  return {kind, value};
}

/** 实例线索的重排风险：只有 data-review-id 是稳定身份。 */
export function instanceRiskOf(kind: JsxAnchorInstanceKind | null): 'none' | 'reorder' {
  return kind === 'data-review-id' ? 'none' : 'reorder';
}

/**
 * 由**服务端可信 manifest** 组装完整 `JsxAnchor`。
 *
 * 客户端只提供 `definitionId` 与实例线索；文件/范围/源码哈希全部来自 manifest。
 * 定义不存在 → null（调用方应显式拒绝或降级，绝不凭空造）。
 */
export function buildJsxAnchor(input: {
  manifest: JsxManifest | null | undefined;
  definitionId: string;
  instance: JsxAnchorInstance | null;
}): JsxAnchor | null {
  const parsed = parseDefinitionId(input.definitionId);
  if (!parsed) return null;
  const def = lookupDefinition(input.manifest, input.definitionId);
  if (!def) return null;
  if (!isSafeProjectRelative(def.file)) return null;
  // 键必须自洽：manifest 里的键与 def.file/start 指向同一位置。
  if (definitionIdOf(def.file, def.start) !== input.definitionId) return null;

  const anchor: JsxAnchor = {
    definitionId: input.definitionId,
    file: def.file,
    tagName: def.tagName,
    start: {line: def.start.line, column: def.start.column},
    end: {line: def.end.line, column: def.end.column},
    sourceSha256: def.sourceSha256,
    instance: input.instance,
    instanceRisk: instanceRiskOf(input.instance?.kind ?? null),
    precision: 'element',
  };
  // 结构键随锚点一起落盘（旧缓存没有这些键时保持缺省，字节语义不变）。
  if (def.contentKey) anchor.contentKey = def.contentKey;
  if (def.contextKey) anchor.contextKey = def.contextKey;
  if (def.stableId) anchor.stableId = def.stableId;
  // 稳定来源范围证据 + 创建时同构候选摘要（实现设计 §5.3.1）：读时判定用，读时不回写。
  if (def.scopeKey) {
    anchor.scopeKey = def.scopeKey;
    anchor.sameScopeCandidates = countSameScopeCandidates(input.manifest, def);
  }
  return anchor;
}

/**
 * 创建时**同范围内**同标签同字节的候选数（含自身）。
 *
 * 「同范围」= 同 `scopeKey`；无 `scopeKey`（旧缓存）时退化为同文件。
 * 只用于记录创建时快照，读时不重算、不回写。
 */
function countSameScopeCandidates(
  manifest: JsxManifest | null | undefined,
  def: JsxDefinition,
): number {
  if (!manifest) return 1;
  const defs = Object.values(manifest.definitions);
  const sameScope = (d: JsxDefinition) =>
    def.scopeKey ? d.scopeKey === def.scopeKey : d.file === def.file;
  return defs.filter(
    (d) => sameScope(d) && d.tagName === def.tagName && d.sourceSha256 === def.sourceSha256,
  ).length;
}

/**
 * 读时复核：拿已存锚点的 `sourceSha256` 与当前 manifest 同键定义比较。
 *
 * - 无锚点 → `container-anchor`（旧标注，行为不变）。
 * - manifest 里没有该键（重建后行号漂移 / 源码已删）→ `unresolved`，需复核。
 * - 哈希一致 → `precise-jsx`。
 * - 哈希不一致 → `precise-jsx-stale`，需复核；**不改写已存值**。
 */
export function classifyJsxAnchor(input: {
  anchor: JsxAnchor | null | undefined;
  manifest: JsxManifest | null | undefined;
}): {precision: JsxPrecision; needsReview: boolean; reason?: string} {
  const {anchor, manifest} = input;
  if (!anchor || anchor.precision !== 'element') {
    return {precision: 'container-anchor', needsReview: false};
  }
  if (!isSafeProjectRelative(anchor.file)) {
    return {precision: 'unresolved', needsReview: true, reason: '记录的文件路径不安全'};
  }
  const def = lookupDefinition(manifest, anchor.definitionId);
  if (!def) {
    return {
      precision: 'unresolved',
      needsReview: true,
      reason: '当前构建中找不到该 JSX 定义（源码可能已改动或删除）',
    };
  }
  if (def.sourceSha256 !== anchor.sourceSha256) {
    return {
      precision: 'precise-jsx-stale',
      needsReview: true,
      reason: '该 JSX 元素源码已变更',
    };
  }
  return {precision: 'precise-jsx', needsReview: false};
}

/** 供 UI 显示的可复制位置文本：`src/Act2.tsx:31:9`。 */
export function formatJsxLocation(anchor: JsxAnchor): string {
  return `${anchor.file}:${anchor.start.line}:${anchor.start.column}`;
}

/** 供 UI 显示的源码范围文本：`31:9 – 31:38`。 */
export function formatJsxRange(anchor: JsxAnchor): string {
  return `${anchor.start.line}:${anchor.start.column} – ${anchor.end.line}:${anchor.end.column}`;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------- 定义级定位（读时）

/**
 * 定义级定位解析（纯函数，绝不改写传入锚点，也不写盘）。
 *
 * 证据分层（实现设计 §5.2/§5.3，协调裁决）：
 * - **元素自身稳定标识**（`data-review-id`）能续认内容已变的定义（`edited`）；
 * - **定义内容**（原始切片哈希 / 规范化内容键）能证明「内容未变」；
 * - **局部上下文**只作约束与消歧，永不独自续认语义已变的定义。
 *
 * `definitionId` 是位置不是身份：仅用于取候选，存在同标签同字节的其它定义时
 * 单凭键命中不得判 `exact`。
 */
export function resolveAnchor(input: {
  anchor: JsxAnchor | null | undefined;
  manifest: JsxManifest | null | undefined;
}): AnchorResolution | null {
  const anchor = input.anchor;
  if (!anchor || anchor.precision !== 'element') return null;

  const stored = {
    definitionId: anchor.definitionId,
    file: anchor.file,
    tagName: anchor.tagName,
    start: {line: anchor.start.line, column: anchor.start.column},
    end: {line: anchor.end.line, column: anchor.end.column},
    sourceSha256: anchor.sourceSha256,
  };
  const base = (status: DefinitionStatus, extra: Partial<AnchorResolution['definition']> = {}, current: ResolvedDefinitionPoint | null = null, jump: 'allowed' | 'disabled' = 'disabled', infoOnly = false): AnchorResolution => {
    // 实例可定位 ≠ 定义可定位（验收后裁决 A）：实例无法确认时，定义状态仍可作信息
    // 展示，但**不得**允许跳转或点亮任何实例。`cssPath` 与「无实例线索」永远不是
    // 实例身份；裸 React key 只在已知定义（且非「内容已变化」）时作线索。
    const confirmedStatus =
      status === 'exact' || status === 'moved' || status === 'formatted' || status === 'edited';
    const kind = anchor.instance?.kind ?? null;
    const ambiguous =
      anchor.instance == null ||
      kind === 'css-path' ||
      (kind === 'react-key' &&
        (!confirmedStatus || (status === 'edited' && extra.change === 'content-changed')));
    const instance = {
      stored: anchor.instance ?? null,
      risk: anchor.instanceRisk ?? instanceRiskOf(kind),
      verification: 'stored-only' as const,
      ambiguous,
    };
    // `infoOnly`：旧锚的历史兼容精准命中只作信息展示（裁决 I），强制禁用跳转与复制。
    return {
      definition: {status, stored, current, ...extra, ...(infoOnly ? {infoOnly: true} : {})},
      instance,
      currentLocation: current ? {file: current.file, line: current.line, column: current.column} : null,
      jump: jump === 'allowed' && !ambiguous && !infoOnly ? 'allowed' : 'disabled',
    };
  };

  const manifest = input.manifest;
  if (!manifest || (manifest.version !== 1 && manifest.version !== 2) || !isPlainRecord(manifest.definitions)) {
    return base('build-unavailable', {reason: '当前构建缺少源码定义表，定位暂不可用'});
  }

  const defs = Object.values(manifest.definitions);
  const sameTag = (d: JsxDefinition) => d.tagName === anchor.tagName;
  const sameBytes = (d: JsxDefinition) => sameTag(d) && d.sourceSha256 === anchor.sourceSha256;
  const sameContent = (d: JsxDefinition) => sameTag(d) && !!anchor.contentKey && d.contentKey === anchor.contentKey;
  const sameContext = (d: JsxDefinition) => sameTag(d) && !!anchor.contextKey && d.contextKey === anchor.contextKey;
  const sameStable = (d: JsxDefinition) => sameTag(d) && !!anchor.stableId && d.stableId === anchor.stableId;

  const stableId = typeof anchor.stableId === 'string' && anchor.stableId.length > 0 ? anchor.stableId : null;

  // 元素自身稳定标识必须是**全 manifest 范围内唯一**的（验收后裁决 B）：
  // 同一个 `data-review-id` 出现在不同标签上也算重复，不因「标签匹配」而放行。
  if (stableId) {
    const sameIdAnywhere = defs.filter((d) => d.stableId === stableId);
    if (sameIdAnywhere.length > 1) {
      return base('ambiguous', {reason: '元素稳定标识在当前构建中重复，身份不唯一，请重新点选', candidateCount: sameIdAnywhere.length});
    }
  }

  // 稳定来源范围证据（裁决 G/H）：`scopeKey` 只描述**稳定**作用域（文件 + 命名组件
  // + 稳定祖先结构），不含父展示属性 / 兄弟序号 / 无关兄弟签名。因此「新增无关兄弟」
  // 「父元素加 role」不改变它——它们绝不能把未变元素判成「源码已变」。
  const anchorScopeKey =
    typeof anchor.scopeKey === 'string' && anchor.scopeKey.length > 0 ? anchor.scopeKey : null;
  const sameScope = (d: JsxDefinition): boolean => {
    if (stableId && d.stableId === stableId) return true;
    if (anchorScopeKey) return d.scopeKey === anchorScopeKey;
    // 旧锚无 scopeKey：退化为「至少同文件」（历史兼容下限，见裁决 I）。
    return d.file === anchor.file;
  };
  // 作用域可比（裁决 C）：判 `moved` / 仅格式变化必须有「说明充分的作用域证据」。
  // 有 `scopeKey` 时按它判定；旧锚退化为同文件 + 旧 `contextKey`（若有）。
  const scopeComparable = (d: JsxDefinition): boolean => {
    if (stableId && d.stableId === stableId) return true;
    if (anchorScopeKey) return d.scopeKey === anchorScopeKey;
    if (d.file !== anchor.file) return false;
    if (anchor.contextKey) return d.contextKey === anchor.contextKey;
    return true;
  };
  // 创建时快照：同范围内是否本来就多于一个同字节候选（§5.3.1）。
  // 旧锚没有该字段 → 不推断「原范围内唯一」，因此不得据此进入快路径 `exact`。
  const sameScopeCandidates =
    typeof anchor.sameScopeCandidates === 'number' && Number.isSafeInteger(anchor.sameScopeCandidates)
      ? anchor.sameScopeCandidates
      : null;
  // 结构键是否齐全：完全没有结构键的是**旧锚**（上线结构指纹之前），只作历史兼容
  // 信息展示；有结构键却缺稳定作用域证据的是**匿名新锚**，必须安全降级（裁决 H）。
  const hasStructuralKeys = !!(anchor.contentKey || anchor.contextKey);
  const isLegacyAnchor = !hasStructuralKeys;
  const lacksScopeEvidence = anchorScopeKey === null || sameScopeCandidates === null;

  const toPoint = (d: JsxDefinition): ResolvedDefinitionPoint => ({
    definitionId: definitionIdOf(d.file, d.start),
    file: d.file,
    tagName: d.tagName,
    start: {line: d.start.line, column: d.start.column},
    end: {line: d.end.line, column: d.end.column},
    sourceSha256: d.sourceSha256,
    line: d.start.line,
    column: d.start.column,
  });

  // 有可信自身标识时，内容匹配必须同时认同同一标识：别处复制来的同内容定义
  // 不能顶替「原定义已删除」。
  const identityAgrees = (d: JsxDefinition) => (stableId ? d.stableId === stableId : true);
  const sameBytesWithIdentity = (d: JsxDefinition) => sameBytes(d) && identityAgrees(d);
  const sameContentWithIdentity = (d: JsxDefinition) => sameContent(d) && identityAgrees(d);

  // 1. 快路径：仅取候选，不单独证明身份。
  //
  // 正向条件（裁决 G，实现设计 §5.3 第 1 步）：
  //   (a) 原目标字节未变（`sourceSha256` 相等）+ `definitionId` 仍命中 +
  //       同稳定作用域（`scopeKey`）内该定义仍唯一 + 创建时原范围就唯一；或
  //   (b) 元素自身稳定标识可信、全 manifest 唯一，且键命中项认同该标识。
  //
  // **不得**用 `contextKey` 判范围：无关兄弟增删 / 父展示属性变化会改变 `contextKey`，
  // 但那些变化与定位无关，不能把未变元素降级（复验 §8.6 的根因）。
  const keyed = manifest.definitions[anchor.definitionId];
  if (keyed && sameBytes(keyed)) {
    // 快路径的唯一性按**全 manifest** 判定（裁决 J / L-22）：只要还有另一处同标签
    // 同字节定义，键命中就不得判 `exact`，原有歧义未消除即禁用动作。
    const globalSameBytes = defs.filter(sameBytes);
    const globallyUnique = globalSameBytes.length === 1;
    // 可信、唯一的元素自身稳定标识未被候选否定即确认身份（§5.3 第 1 步 (b)）。
    const confirmedByIdentity = stableId !== null && keyed.stableId === stableId;
    // 创建时原范围内就唯一（`sameScopeCandidates <= 1`）；旧锚无该证据 → 不进入 (a)。
    const wasUniqueAtCreation = sameScopeCandidates !== null && sameScopeCandidates <= 1;
    if (confirmedByIdentity) {
      return base('exact', {}, toPoint(keyed), 'allowed');
    }
    // 新锚且作用域证据齐全：同键同字节 + 全表唯一 + 创建时唯一 + 作用域可比 → exact。
    if (!lacksScopeEvidence && globallyUnique && wasUniqueAtCreation && scopeComparable(keyed)) {
      return base('exact', {}, toPoint(keyed), 'allowed');
    }
    // 旧锚精准命中（裁决 I）：同键 + 同字节 + 全 manifest 同标签同字节唯一 + 同文件，
    // 只作**信息展示**，不提供跳转与复制。
    if (isLegacyAnchor && globallyUnique && keyed.file === anchor.file) {
      return base('exact', {}, toPoint(keyed), 'allowed', true);
    }
    // 匿名新锚（有结构键但无稳定作用域证据）：安全降级（裁决 H），不冒进为 exact。
    if (!isLegacyAnchor && lacksScopeEvidence) {
      return base('unresolved', {
        reason: '当前定义缺少可核对的稳定作用域证据（匿名组件或无稳定祖先），无法确认身份；请重新点选',
        candidateCount: 1,
      });
    }
    // 存在同标签同字节的其它定义，或创建时本就多候选，或作用域不可比：不得判 exact。
  }

  // 同构剩余项不续认（裁决 H / §5.3.1）：创建时就是多个同字节实例之一时，即使读时
  // 范围内只剩一个（余项占回同键），也不得判 `exact` / `moved`——余项与原目标不可区分。
  const createdAmongTwins = sameScopeCandidates !== null && sameScopeCandidates > 1;

  // 2. 内容层：同字节（位置变了，内容没变）。
  // 全局唯一但跨文件 / 跨组件不可比时**不得**续认为移动（验收后裁决 C）。
  const byteMatches = defs.filter(sameBytesWithIdentity);
  if (byteMatches.length === 1) {
    const only = byteMatches[0];
    if (createdAmongTwins) {
      return base('unresolved', {
        reason: '创建时该范围存在多个同构实例，无法确认剩余的是原目标；请重新点选',
        candidateCount: 1,
      });
    }
    if (scopeComparable(only)) return base('moved', {}, toPoint(only), 'allowed');
    return base('unresolved', {
      reason: '内容相同但作用域不可比（另一文件或另一组件），无法确认仍是原定义；请重新点选',
      candidateCount: 1,
    });
  }
  if (byteMatches.length > 1) {
    // 裁决 J / L-22：manifest 里仍有同标签同字节定义时，**原有歧义未消除**。
    // `contextKey` 只能消歧、不能作身份证据；即使收窄到 1 个，也不得发出可执行的
    // `moved`（尤其当收窄结果就是原位置本身时——位置未变更不能称「已移动」）。
    // 只有可信且唯一的元素自身稳定标识才能排除身份歧义（见上文 `identityAgrees`）。
    const narrowed = narrowByContext(byteMatches, sameContext);
    return base('ambiguous', {
      reason: '当前构建中存在多处内容相同的定义，重复候选未消除，无法唯一确认，请重新点选',
      candidateCount: narrowed.length,
    }, null, 'disabled');
  }

  // 3. 规范化内容层：仅格式变化（原始字节不同、规范化内容相同）。
  if (anchor.contentKey) {
    const contentMatches = defs.filter(sameContentWithIdentity);
    if (contentMatches.length === 1) {
      const only = contentMatches[0];
      if (scopeComparable(only)) return base('formatted', {change: 'format-only'}, toPoint(only), 'allowed');
      return base('unresolved', {
        reason: '规范化内容相同但作用域不可比，无法确认仍是原定义；请重新点选',
        candidateCount: 1,
      });
    }
    if (contentMatches.length > 1) {
      // 同第 2 步：规范化内容相同的重复候选仍在时，`contextKey` 收窄不能消除歧义，
      // 不得据此发出可执行的 `formatted`（裁决 J / A6）。
      const narrowed = narrowByContext(contentMatches, sameContext);
      return base('ambiguous', {
        reason: '多处定义规范化内容相同，重复候选未消除，无法唯一确认，请重新点选',
        candidateCount: narrowed.length,
      }, null, 'disabled');
    }
  }

  // 4a. 内容已变：只有元素自身稳定标识能续认。
  if (stableId) {
    const ownCandidates = defs.filter(sameStable);
    if (ownCandidates.length === 1) {
      return base('edited', {change: 'content-changed'}, toPoint(ownCandidates[0]), 'allowed');
    }
    if (ownCandidates.length > 1) {
      return base('ambiguous', {reason: '元素稳定标识重复，身份不唯一，请重新点选', candidateCount: ownCandidates.length}, null, 'disabled');
    }
    // 稳定标识出现在别的标签上：身份冲突，不静默改指。
    const movedToOtherTag = defs.find((d) => d.stableId === stableId);
    if (movedToOtherTag) {
      return base('ambiguous', {reason: '元素稳定标识已指向另一个定义，身份冲突，请重新点选', candidateCount: 1}, null, 'disabled');
    }
    // 可信自身标识在整份定义表里都不存在：该定义已被删除。
    // 此时**不得**改用局部上下文把别处的同内容元素续认成原目标。
    return base('unresolved', {
      reason: '源码定位已失效，相关代码可能已修改',
      candidateCount: 0,
    });
  }

  // 4b. 局部上下文只作约束，永不独自续认内容已变的定义。
  if (anchor.contextKey) {
    const scopeCandidates = defs.filter(sameContext);
    if (scopeCandidates.length === 1) {
      return base('unresolved', {
        reason: '定义内容已变化，且无元素自身稳定标识，无法确认仍是原定义',
        candidateCount: 1,
      });
    }
    if (scopeCandidates.length > 1) {
      return base('ambiguous', {
        reason: '多处候选定义内容不同而局部上下文相同，无法确认原定义，请重新点选',
        candidateCount: scopeCandidates.length,
      });
    }
  }

  // 5. 旧锚点（无结构键）：跨行号追踪能力不可用，不误判为「源码已改」。
  if (!anchor.contentKey && !anchor.contextKey) {
    return base('structure-unavailable', {
      reason: '该意见创建于定义指纹上线前，无法跨行号追踪；请重新点选',
    });
  }

  // 6. 有结构键但无任何候选：定义已删除。
  return base('unresolved', {reason: '源码定位已失效，相关代码可能已修改'});
}

/** 用局部上下文收窄候选；收窄不到 1 个时保持原样（由调用方判 ambiguous）。 */
function narrowByContext(
  candidates: JsxDefinition[],
  sameContext: (d: JsxDefinition) => boolean,
): JsxDefinition[] {
  const narrowed = candidates.filter(sameContext);
  return narrowed.length > 0 ? narrowed : candidates;
}

/** 等价别名：部分调用方按「解析定义」的语义命名入口。 */
export function resolveDefinition(input: {
  anchor: JsxAnchor | null | undefined;
  manifest: JsxManifest | null | undefined;
}): AnchorResolution | null {
  return resolveAnchor(input);
}
