/** 原生序列树：纯函数层（R11-SEQ-01/02/03，v0.4.0）。
 *
 * 输入是 Remotion 注册表里的原始 `TSequence` 快照，输出是带绝对窗口的稳定节点。
 * 无 DOM / React / Node 内置依赖，可被 `node --test` 直接导入。
 *
 * 绝对窗口口径以 [系统设计 §3.5](../doc/remotion-native-timeline-design.md) 的
 * **浏览器实测表**为准（`test/unit/sequence-tree.test.ts` 的 S-U01…S-U13 锁定）：
 *
 * - `duration` 是父时钟长度，内容帧数 `content = duration × rate`；
 * - 可见窗口起点由 `from` 决定，`trim` 只平移局部时钟（不移动窗口）；
 * - 子序列起点还受父序列 `trim` 影响（Remotion 的 `cumulatedFrom` 链），
 *   因此这里按「父局部时钟零点」递归求解，而不是简单的 `父窗口起点 + from`。
 */

const EPS = 1e-6;
const KEY_MAX = 200;

/**
 * 结构性透明包装壳：Remotion 自动注册、不属于用户分镜的布局/媒体节点。
 *
 * - `<AbsoluteFill>` 是布局包装（内部注册 `name="<AbsoluteFill>"` 的隐式序列）；
 * - `<Img>` / `<Video>` / `<Audio>` 是媒体包装，注册表里 `type` 为
 *   `image` / `video` / `audio`。
 *
 * 它们默认按透明壳压平：自身不进大纲/时间轴/面包屑/阶梯，子序列上移一层。
 * 用户显式命名的 `<AbsoluteFill name="MyBg">` 的 `displayName` 是 `MyBg`，
 * 不在本集合内，因此保留原有展示行为。
 */
const IMPLICIT_WRAPPER_NAMES = new Set(['<AbsoluteFill>', '<Img>', '<Video>', '<Audio>']);

function isImplicitWrapper(raw: RawSequence): boolean {
  if (raw.type !== 'sequence') return true;
  return IMPLICIT_WRAPPER_NAMES.has(normalizeName(raw.displayName));
}

export type SequenceKind = 'sequence' | 'series' | 'media';

/** 注册表原始序列（`TSequence` 的本工作台子集）。 */
export type RawSequence = {
  id: string;
  type: 'sequence' | 'image' | 'video' | 'audio';
  displayName: string;
  from: number;
  duration: number;
  trimBefore: number | null;
  sequencePlaybackRate: number;
  parent: string | null;
  showInTimeline: boolean;
  isInsideSeries: boolean;
  getCurrentFrame?: (() => number) | null;
  /**
   * 兼容入口：某些来源（夹具/序列化快照）只能按显示名声明父级。
   * 仅当 `parent` 为空且该名字在快照中唯一时生效；真实 `TSequence` 从不带此字段。
   */
  parentName?: string;
};

/** 序列节点：结构键、显示层级、绝对窗口。 */
export type SequenceNode = {
  key: string;
  id: string;
  name: string;
  kind: SequenceKind;
  showInTimeline: boolean;
  /** 被压平的隐藏祖先显示名（调试/tooltip）。 */
  hiddenAncestors: string[];
  /** 按**可见祖先**计算的层级（隐藏父被压平后回到 0）。 */
  depth: number;
  /** 最近的可见祖先键（树形渲染用）。 */
  parentKey: string | null;
  /** 结构父键（可能指向隐藏节点，窗口/局部帧计算用）。 */
  structuralParentKey: string | null;
  from: number;
  rate: number;
  trim: number;
  /** 源码帧数 = duration × rate。 */
  content: number;
  /** 原始父时钟长度（保留供调试）。 */
  duration: number;
  absFrom: number;
  absDuration: number;
  /** 当前是否仍在注册表快照里（消失后保留但置 false）。 */
  live: boolean;
};

type Temp = {
  raw: RawSequence;
  id: string;
  parentId: string | null;
  name: string;
  kind: SequenceKind;
  rate: number;
  trim: number;
  content: number;
  from: number;
  duration: number;
  localZero: number;
  absFrom: number;
  absEnd: number;
  depth: number;
  parentKey: string | null;
  structuralParentKey: string | null;
  hiddenAncestors: string[];
  fullKey: string;
};

const collator = new Intl.Collator('zh-Hans-CN', {numeric: true});

/** 显示名归一化：trim → 折叠空白 → 空串兜底。结构性名字原样保留。 */
export function normalizeName(raw: string): string {
  const trimmed = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return trimmed.length > 0 ? trimmed : '未命名序列';
}

function escapeName(name: string): string {
  return name.replace(/\//g, '%2F').replace(/#/g, '%23');
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function truncateKey(key: string): string {
  if (key.length <= KEY_MAX) return key;
  return `${key.slice(0, KEY_MAX - 1)}…`;
}

function positiveRate(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 1;
}

function safeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function kindOf(raw: RawSequence): SequenceKind {
  if (raw.type !== 'sequence') return 'media';
  return raw.displayName === '<Series>' ? 'series' : 'sequence';
}

/**
 * 构造节点：窗口 → 结构键 → 显示层级。
 *
 * 同名兄弟的序号依赖窗口，因此顺序固定为「先算窗口，再算键」。
 */
export function buildNodes(
  raw: readonly RawSequence[],
  compositionDuration: number,
): SequenceNode[] {
  const compDuration = Number.isFinite(compositionDuration) && compositionDuration > 0
    ? compositionDuration
    : 0;

  const temps: Temp[] = raw.map((item) => {
    const rate = positiveRate(item.sequencePlaybackRate);
    const duration = safeNumber(item.duration, 0);
    const trim = item.trimBefore === null || item.trimBefore === undefined
      ? 0
      : safeNumber(item.trimBefore, 0);
    return {
      raw: item,
      id: item.id,
      parentId: item.parent ?? null,
      name: normalizeName(item.displayName),
      kind: kindOf(item),
      rate,
      trim,
      content: duration * rate,
      from: safeNumber(item.from, 0),
      duration,
      localZero: 0,
      absFrom: 0,
      absEnd: 0,
      depth: 0,
      parentKey: null,
      structuralParentKey: null,
      hiddenAncestors: [],
      fullKey: '',
    };
  });

  const byId = new Map<string, Temp>();
  for (const temp of temps) byId.set(temp.id, temp);

  // 兼容入口：`parentName`（真实 TSequence 从不带它）在名字唯一时补成父 id。
  const nameCounts = new Map<string, number>();
  for (const temp of temps) nameCounts.set(temp.name, (nameCounts.get(temp.name) ?? 0) + 1);
  const byName = new Map<string, Temp>();
  for (const temp of temps) byName.set(temp.name, temp);
  for (const temp of temps) {
    if (temp.parentId !== null) continue;
    const parentName = temp.raw.parentName;
    if (typeof parentName !== 'string' || parentName.length === 0) continue;
    if ((nameCounts.get(parentName) ?? 0) !== 1) continue;
    const parent = byName.get(parentName);
    if (parent && parent.id !== temp.id) temp.parentId = parent.id;
  }

  // 结构去重：扫描/快速 seek 期间注册表可能同时持有同一序列的两个随机 id
  // （旧挂载尚未注销、新挂载已注册）。它们结构完全相同，若都保留会让
  // 「同级同名序号」分裂成 #0 / #1，树里出现重复节点。按结构签名保留一个。
  const structuralSignature = (temp: Temp, seen: Set<string>): string => {
    if (seen.has(temp.id)) return '';
    seen.add(temp.id);
    const parent = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    const parentSig = parent ? structuralSignature(parent, seen) : '';
    return [
      parentSig,
      temp.raw.type,
      temp.name,
      temp.from,
      temp.duration,
      temp.trim,
      temp.rate,
      temp.raw.showInTimeline !== false ? '1' : '0',
    ].join('|');
  };
  const kept: Temp[] = [];
  const seenSignatures = new Map<string, Temp>();
  for (const temp of temps) {
    const signature = structuralSignature(temp, new Set());
    const keptParent = seenSignatures.get(signature);
    if (keptParent) {
      // 同一结构的另一份挂载：保留代表，把子节点的 parent 改指代表。
      for (const other of temps) {
        if (other.parentId === temp.id) other.parentId = keptParent.id;
      }
      continue;
    }
    seenSignatures.set(signature, temp);
    kept.push(temp);
  }
  if (kept.length !== temps.length) {
    temps.length = 0;
    temps.push(...kept);
    byId.clear();
    for (const temp of temps) byId.set(temp.id, temp);
  }

  // 父 id 不在快照里 → 视为根（R5：防止半截快照产生孤儿）。
  // 但先试一次「同结构重挂载」修复：父节点可能以另一个随机 id 仍在快照里
  // （旧挂载未注销、新挂载已注册），此时按结构签名找回真正父级。
  const signatureOf = (temp: Temp, seen: Set<string>): string => {
    if (seen.has(temp.id)) return '';
    seen.add(temp.id);
    const parent = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    const parentSig = parent ? signatureOf(parent, seen) : '';
    return [
      parentSig,
      temp.raw.type,
      temp.name,
      temp.from,
      temp.duration,
      temp.trim,
      temp.rate,
      temp.raw.showInTimeline !== false ? '1' : '0',
    ].join('|');
  };
  for (const temp of temps) {
    if (temp.parentId === null || byId.has(temp.parentId)) continue;
    // 重新挂载的瞬间，子序列可能仍指向旧父 id（新父已用另一个随机 id 注册）。
    // 只在能**唯一确定**父级时修复，否则按 R5 视为根，绝不猜测。
    if (typeof temp.raw.parentName === 'string') {
      const byNameCandidates = temps.filter(
        (other) => other.id !== temp.id && other.name === temp.raw.parentName,
      );
      if (byNameCandidates.length === 1) {
        temp.parentId = byNameCandidates[0].id;
        continue;
      }
    }
    // 结构回退：子窗口在父窗口内（同一父时钟），且父必须严格更长。
    const end = temp.from + temp.duration;
    const containing = temps.filter((other) => {
      if (other.id === temp.id) return false;
      if (other.parentId !== null) return false;
      const otherEnd = other.from + other.duration;
      return (
        other.from <= temp.from &&
        end <= otherEnd &&
        otherEnd - other.from > end - temp.from
      );
    });
    if (containing.length === 1) {
      temp.parentId = containing[0].id;
      continue;
    }
    temp.parentId = null;
  }

  const childrenOf = new Map<string | null, Temp[]>();
  for (const temp of temps) {
    const list = childrenOf.get(temp.parentId) ?? [];
    list.push(temp);
    childrenOf.set(temp.parentId, list);
  }
  // 快照顺序不可信（F25）：同级按 id 排序，保证结果确定。
  for (const list of childrenOf.values()) {
    list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const rateCache = new Map<string, number>();
  const cumRate = (temp: Temp): number => {
    const cached = rateCache.get(temp.id);
    if (cached !== undefined) return cached;
    const parent = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    const value = temp.rate * (parent ? cumRate(parent) : 1);
    rateCache.set(temp.id, value);
    return value;
  };
  const parentRate = (temp: Temp): number => {
    const parent = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    return parent ? cumRate(parent) : 1;
  };
  /** Remotion 的 `relativeFrom`：父局部时钟零点相对父起点的偏移。 */
  const relativeFrom = (temp: Temp): number =>
    (temp.from - temp.trim / temp.rate) / parentRate(temp);

  // 父局部时钟零点（绝对帧）：Remotion 的 `cumulatedFrom` 链。
  const localZeroCache = new Map<string, number>();
  const localZero = (temp: Temp): number => {
    const cached = localZeroCache.get(temp.id);
    if (cached !== undefined) return cached;
    const parent = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    const value = parent ? localZero(parent) + relativeFrom(parent) : 0;
    localZeroCache.set(temp.id, value);
    return value;
  };

  const windowCache = new Map<string, {absFrom: number; absEnd: number}>();
  const windowOfTemp = (temp: Temp): {absFrom: number; absEnd: number} => {
    const cached = windowCache.get(temp.id);
    if (cached) return cached;
    const parent = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    const pA = parent ? windowOfTemp(parent).absFrom : 0;
    const pB = parent ? windowOfTemp(parent).absEnd : compDuration;
    const start = localZero(temp) + temp.from / parentRate(temp);
    const lengthAbs = temp.content / cumRate(temp);
    const a = Math.max(pA, start);
    const b = Math.min(pB, start + lengthAbs);
    // `Math.ceil(-EPS)` 得到 -0；归一成 0，避免 `Object.is(-0, 0)` 造成假失败。
    const absFrom = normalizeZero(Math.ceil(a - EPS));
    const absEnd = Math.max(absFrom, normalizeZero(Math.ceil(b - EPS)));
    const result = {absFrom, absEnd};
    windowCache.set(temp.id, result);
    return result;
  };

  // 先算窗口（结构键的序号依赖它）。
  for (const temp of temps) {
    const w = windowOfTemp(temp);
    temp.absFrom = w.absFrom;
    temp.absEnd = w.absEnd;
    temp.localZero = localZero(temp);
  }

  // 结构键：父链 + 转义显示名 + 同名兄弟序号。
  const assignKeys = (parent: Temp | null): void => {
    const children = childrenOf.get(parent ? parent.id : null) ?? [];
    const groups = new Map<string, Temp[]>();
    for (const child of children) {
      const list = groups.get(child.name) ?? [];
      list.push(child);
      groups.set(child.name, list);
    }
    for (const list of groups.values()) {
      list.sort(
        (a, b) =>
          a.absFrom - b.absFrom ||
          a.absEnd - a.absFrom - (b.absEnd - b.absFrom) ||
          collator.compare(a.name, b.name),
      );
      list.forEach((child, ordinal) => {
        const segment = `${escapeName(child.name)}#${ordinal}`;
        child.fullKey = parent ? `${parent.fullKey}/${segment}` : segment;
        child.structuralParentKey = parent ? truncateKey(parent.fullKey) : null;
        assignKeys(child);
      });
    }
  };
  assignKeys(null);

  // 显示层级：隐藏节点、媒体节点与透明包装壳压平，深度按可见祖先计算。
  // 透明包装壳（`<AbsoluteFill>` / 媒体包装）与 `showInTimeline === false` 同语义：
  // 自身不展示，子序列上移一层，窗口与局部时钟仍走 `structuralParentKey`。
  const displayable = (temp: Temp): boolean =>
    temp.raw.showInTimeline !== false &&
    temp.kind !== 'media' &&
    !isImplicitWrapper(temp.raw);

  const assignDisplay = (temp: Temp): void => {
    let ancestor = temp.parentId ? byId.get(temp.parentId) ?? null : null;
    const hidden: string[] = [];
    // 收集整条祖先链上的隐藏节点（不只连续的一段），最近的可见祖先决定层级。
    let nearestVisible: Temp | null = null;
    let cursor = ancestor;
    while (cursor) {
      if (!displayable(cursor)) hidden.push(cursor.name);
      else if (nearestVisible === null) nearestVisible = cursor;
      cursor = cursor.parentId ? byId.get(cursor.parentId) ?? null : null;
    }
    temp.hiddenAncestors = hidden.reverse();
    temp.parentKey = nearestVisible ? truncateKey(nearestVisible.fullKey) : null;
    temp.depth = nearestVisible ? nearestVisible.depth + 1 : 0;
  };
  const walkDisplay = (parent: Temp | null): void => {
    const children = childrenOf.get(parent ? parent.id : null) ?? [];
    for (const child of children) {
      assignDisplay(child);
      walkDisplay(child);
    }
  };
  walkDisplay(null);

  const nodes: SequenceNode[] = temps.map((temp) => ({
    key: truncateKey(temp.fullKey),
    id: temp.id,
    name: temp.name,
    kind: temp.kind,
    // 透明包装壳（`<AbsoluteFill>` / 媒体包装）按 `showInTimeline === false` 的语义
    // 参与展示判定：所有下游（大纲/时间轴/面包屑/阶梯/命中路径）只看这一个字段，
    // 因此壳子不会泄漏到任何一处，其子序列已在上面压平到最近的可见祖先。
    showInTimeline:
      temp.raw.showInTimeline !== false && !isImplicitWrapper(temp.raw),
    hiddenAncestors: temp.hiddenAncestors,
    depth: temp.depth,
    parentKey: temp.parentKey,
    structuralParentKey: temp.structuralParentKey,
    from: temp.from,
    rate: temp.rate,
    trim: temp.trim,
    content: temp.content,
    duration: temp.duration,
    absFrom: temp.absFrom,
    absDuration: temp.absEnd - temp.absFrom,
    live: true,
  }));

  return dedupeByKey(nodes);
}

/** 同结构键去重（重新挂载会产生新随机 id，但结构键不变）。 */
function dedupeByKey(nodes: SequenceNode[]): SequenceNode[] {
  const byKey = new Map<string, SequenceNode>();
  for (const node of nodes) {
    const existing = byKey.get(node.key);
    if (!existing) {
      byKey.set(node.key, node);
      continue;
    }
    if (node.live && !existing.live) byKey.set(node.key, node);
  }
  return sortNodes([...byKey.values()]);
}

/** 扁平排序：absFrom → absDuration → 名称 → 结构键。 */
export function sortNodes(nodes: readonly SequenceNode[]): SequenceNode[] {
  return [...nodes].sort(
    (a, b) =>
      a.absFrom - b.absFrom ||
      a.absDuration - b.absDuration ||
      collator.compare(a.name, b.name) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
}

function byKey(nodes: readonly SequenceNode[]): Map<string, SequenceNode> {
  const map = new Map<string, SequenceNode>();
  for (const node of nodes) map.set(node.key, node);
  return map;
}

/**
 * 局部帧映射（与 Player 的 `getCurrentFrame()` 同源）：
 * `(父局部帧 - from) × rate + trim`。
 */
export function localOf(
  nodes: readonly SequenceNode[],
  key: string,
  abs: number,
): number {
  const map = byKey(nodes);
  const node = map.get(key);
  if (!node) return abs;
  const parentLocal = node.structuralParentKey
    ? localOf(nodes, node.structuralParentKey, abs)
    : abs;
  return (parentLocal - node.from) * node.rate + node.trim;
}

/** 当前帧可见的全部节点（含隐藏与媒体，半开区间）。 */
export function visibleAt(nodes: readonly SequenceNode[], abs: number): SequenceNode[] {
  return nodes.filter(
    (node) => abs >= node.absFrom && abs < node.absFrom + node.absDuration,
  );
}

function isVisible(node: SequenceNode, abs: number): boolean {
  return abs >= node.absFrom && abs < node.absFrom + node.absDuration;
}

/**
 * 命中路径：根在前、最内层在后。
 *
 * 隐藏节点与媒体节点不进入路径（R3/R4）；兄弟重叠时取 `absFrom` 较大者
 * （后开始的那段），同起点时按结构键确定性地取一个。
 */
export function hitPath(nodes: readonly SequenceNode[], abs: number): SequenceNode[] {
  // 只含空隐式 `<AbsoluteFill>` 包装的合成视为「零序列」（与大纲/回退单轨同口径）。
  const displayable = displayableNodes(nodes);
  // 隐式 `<AbsoluteFill>` 是布局包装，不是「段」：命中路径把它压缩掉，
  // 最内层序列与面包屑因此落在用户命名的 `<Sequence>` 上（ledger/example 断言）。
  const candidates = displayable.filter(
    (node) => !IMPLICIT_NAMES.has(node.name) && isVisible(node, abs),
  );
  if (candidates.length === 0) return [];
  const keySet = new Set(candidates.map((node) => node.key));
  const nearestNamedAncestor = (node: SequenceNode): string | null => {
    let parentKey = node.parentKey;
    while (parentKey) {
      if (keySet.has(parentKey)) return parentKey;
      const parent = displayable.find((candidate) => candidate.key === parentKey);
      parentKey = parent?.parentKey ?? null;
    }
    return null;
  };
  const children = new Map<string | null, SequenceNode[]>();
  for (const node of candidates) {
    const parentKey = nearestNamedAncestor(node);
    const list = children.get(parentKey) ?? [];
    list.push(node);
    children.set(parentKey, list);
  }
  const pick = (list: SequenceNode[] | undefined): SequenceNode | null => {
    if (!list || list.length === 0) return null;
    const sorted = [...list].sort(
      (a, b) =>
        a.absFrom - b.absFrom ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
    return sorted[sorted.length - 1] ?? null;
  };
  const path: SequenceNode[] = [];
  let current = pick(children.get(null));
  while (current) {
    path.push(current);
    current = pick(children.get(current.key));
  }
  return path;
}

/** 结构性隐式序列名：`<AbsoluteFill>` 是布局包装，不是用户写的「段」。 */
const IMPLICIT_NAMES = new Set(['<AbsoluteFill>']);

/**
 * 可见序列（大纲/时间轴/阶梯共用）：排除隐藏、媒体与透明包装壳。
 *
 * `<AbsoluteFill>` / 媒体包装已在建节点时按 `showInTimeline === false` 压平，
 * 因此这里的第一道过滤就足以把它们挡在大纲、时间轴、面包屑与阶梯之外；
 * 其子序列已经上移到最近的可见祖先。`IMPLICIT_NAMES` 仅作最后一道防线，
 * 防止外部传入的节点绕过建节点阶段。
 */
export function displayableNodes(nodes: readonly SequenceNode[]): SequenceNode[] {
  const base = nodes.filter(
    (node) => node.showInTimeline !== false && node.kind !== 'media',
  );
  const hasDisplayableDescendant = (node: SequenceNode): boolean =>
    base.some((other) => {
      if (other.key === node.key) return false;
      let parentKey = other.parentKey;
      while (parentKey) {
        if (parentKey === node.key) return true;
        parentKey = base.find((n) => n.key === parentKey)?.parentKey ?? null;
      }
      return false;
    });
  return base.filter(
    (node) => !IMPLICIT_NAMES.has(node.name) || hasDisplayableDescendant(node),
  );
}

/** 叶序列阶梯：没有可见子节点的可见序列，按 absFrom 升序。 */
export function ladder(nodes: readonly SequenceNode[]): SequenceNode[] {
  const visible = displayableNodes(nodes);
  const parentKeys = new Set(
    visible.map((node) => node.parentKey).filter((key): key is string => key !== null),
  );
  return visible
    .filter((node) => !parentKeys.has(node.key))
    .sort(
      (a, b) =>
        a.absFrom - b.absFrom || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
}

export type DepthRow = {depth: number; nodes: SequenceNode[]};

/** 按深度分轨：depth ≥ 2 全部收敛到第 3 行。 */
export function groupByDepth(nodes: readonly SequenceNode[]): DepthRow[] {
  const visible = displayableNodes(nodes);
  if (visible.length === 0) return [];
  const rows = new Map<number, SequenceNode[]>();
  for (const node of visible) {
    const depth = Math.min(node.depth, 2);
    const list = rows.get(depth) ?? [];
    list.push(node);
    rows.set(depth, list);
  }
  return [...rows.keys()]
    .sort((a, b) => a - b)
    .map((depth) => ({depth, nodes: sortNodes(rows.get(depth)!)}));
}

export type LadderKind = 'group' | 'segment';

/** 阶梯起点（去重后升序）。 */
function ladderStarts(nodes: readonly SequenceNode[], kind: LadderKind): number[] {
  const list =
    kind === 'group'
      ? displayableNodes(nodes).filter((node) => node.depth === 0)
      : ladder(nodes);
  const starts: number[] = [];
  for (const node of list) {
    if (!starts.includes(node.absFrom)) starts.push(node.absFrom);
  }
  return starts.sort((a, b) => a - b);
}

/** 上一段/上一组起点：段内回本段起点，起点回上一段，首段禁用。 */
export function prevLadderTarget(
  nodes: readonly SequenceNode[],
  frame: number,
  kind: LadderKind,
): number | null {
  const starts = ladderStarts(nodes, kind);
  let index = -1;
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] <= frame) index = i;
    else break;
  }
  if (index < 0) return null;
  if (starts[index] === frame) return index === 0 ? null : starts[index - 1];
  return starts[index];
}

/** 下一段/下一组起点：无下一段禁用。 */
export function nextLadderTarget(
  nodes: readonly SequenceNode[],
  frame: number,
  kind: LadderKind,
): number | null {
  const starts = ladderStarts(nodes, kind);
  if (starts.length === 0) return null;
  let index = -1;
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] <= frame) index = i;
    else break;
  }
  if (index < 0) return starts[0];
  return starts[index + 1] ?? null;
}
