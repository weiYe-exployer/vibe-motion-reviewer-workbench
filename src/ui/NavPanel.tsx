/** 左侧导航：合成目录树 + 分幕/分镜大纲（R10-NAV）。
 *
 * 数据全部来自浏览器侧已有来源：
 *  - 合成与目录：`CompositionManager` 收割的 `compositions` / `folders`；
 *  - 幕与镜头：`/api/meta` 的 `timelines[compositionId]`。
 *
 * 不新增服务端解析，也不改动任何既有 DOM 契约。折叠状态与 Tab 不持久化。
 *
 * 目录按「完整路径」逐行渲染（`Vertical`、`Vertical/Social`、`Wide`），
 * 子级通过缩进与排序体现层级；每行的合成挂在该行自己的列表里，
 * 因此 `Vertical/Social` 行内包含 `Nav-Square-1x1`。
 */

import React from 'react';
import type {Note} from '../shared/types.ts';
import {aspectBadge, formatCompositionSummary, sizeVerdict} from '../shared/composition.ts';
import type {SequenceNode} from '../shared/sequence-tree.ts';
import type {ScanState} from './useSequences.ts';

export type NavTab = 'compositions' | 'outline';

export type FolderInfo = {name: string; parent: string | null; order: number | null};

/** 收割的合成：`CompositionInfo` 的既有字段 + 目录树所需的本地字段。 */
export type HarvestedComposition = {
  id: string;
  width: unknown;
  height: unknown;
  fps: number;
  durationInFrames: number;
  folderName: string | null;
  parentFolderName: string | null;
  order: number | null;
  defaultProps?: Record<string, unknown>;
};

type Props = {
  compositions: HarvestedComposition[];
  folders: FolderInfo[];
  activeId: string | null;
  onSelect: (id: string) => void;
  /** 当前合成的序列目录（已按可见祖先计算 depth，隐藏节点已压平）。 */
  sequences: SequenceNode[];
  /** 扫描状态：驱动空态与「正在扫描」占位。 */
  scan: ScanState;
  /** 当前帧的命中路径（根在前、最内层在后）。 */
  hitPath: SequenceNode[];
  /** 当前帧需要高亮的全部序列键（含同帧重叠的兄弟段）。 */
  currentKeys: ReadonlySet<string>;
  frame: number;
  notes: Note[];
  onSeek: (frame: number) => void;
  collapsed: boolean;
  tab: NavTab;
  onTab: (tab: NavTab) => void;
};

type FolderRow = {
  path: string;
  name: string;
  depth: number;
  compositions: HarvestedComposition[];
};

const collator = new Intl.Collator('zh-Hans-CN', {numeric: true});

function folderPath(parent: string | null, name: string): string {
  return parent ? `${parent}/${name}` : name;
}

/** 目录行：按完整路径排序（同级先 folder 后合成由行的分组体现）。 */
function buildRows(
  compositions: HarvestedComposition[],
  folders: FolderInfo[],
): {rows: FolderRow[]; rootCompositions: HarvestedComposition[]; orphans: Set<string>} {
  const known = new Map<string, FolderInfo>();
  for (const folder of folders) known.set(folderPath(folder.parent, folder.name), folder);

  const rows: FolderRow[] = [];
  for (const path of [...known.keys()].sort((a, b) => collator.compare(a, b))) {
    rows.push({
      path,
      name: known.get(path)!.name,
      depth: path.split('/').length - 1,
      compositions: [],
    });
  }
  const byPath = new Map(rows.map((row) => [row.path, row]));

  const rootCompositions: HarvestedComposition[] = [];
  const orphans = new Set<string>();
  for (const comp of compositions) {
    const path =
      comp.folderName === null ? null : folderPath(comp.parentFolderName, comp.folderName);
    const row = path === null ? undefined : byPath.get(path);
    if (row) row.compositions.push(comp);
    else {
      rootCompositions.push(comp);
      if (comp.folderName !== null) orphans.add(comp.id);
    }
  }
  for (const row of rows) row.compositions = sortCompositions(row.compositions);
  return {rows, rootCompositions: sortCompositions(rootCompositions), orphans};
}

function sortCompositions(list: HarvestedComposition[]): HarvestedComposition[] {
  return [...list].sort((a, b) => collator.compare(a.id, b.id));
}

export const NavPanel: React.FC<Props> = ({
  compositions,
  folders,
  activeId,
  onSelect,
  sequences,
  scan,
  hitPath,
  currentKeys,
  frame,
  notes,
  onSeek,
  collapsed,
  tab,
  onTab,
}) => {
  const [searchCompositions, setSearchCompositions] = React.useState('');
  const [searchOutline, setSearchOutline] = React.useState('');
  // 手动折叠状态（搜索期间被临时覆盖，清空搜索后恢复）。
  const [collapsedFolders, setCollapsedFolders] = React.useState<Set<string>>(new Set());
  const [collapsedActs, setCollapsedActs] = React.useState<Set<string>>(new Set());

  const active = compositions.find((c) => c.id === activeId) ?? null;

  // 切换合成：清空搜索词（两个 Tab 各自独立）。
  React.useEffect(() => {
    setSearchCompositions('');
    setSearchOutline('');
  }, [activeId]);

  const {rows, rootCompositions, orphans} = React.useMemo(
    () => buildRows(compositions, folders),
    [compositions, folders],
  );

  const query = searchCompositions.trim().toLowerCase();
  const matchingIds = React.useMemo(() => {
    if (!query) return null;
    return new Set(
      compositions.filter((c) => c.id.toLowerCase().includes(query)).map((c) => c.id),
    );
  }, [compositions, query]);

  const renderComposition = (comp: HarvestedComposition) => {
    const verdict = sizeVerdict(comp.width, comp.height);
    const isActive = comp.id === activeId;
    return (
      <li key={comp.id} className="nav__leaf">
        <button
          type="button"
          className={`nav__comp${isActive ? ' nav__comp--active' : ''}`}
          data-testid="nav-composition"
          data-composition-id={comp.id}
          data-active={isActive ? 'true' : 'false'}
          data-invalid-size={verdict.ok ? undefined : 'true'}
          data-orphan-folder={orphans.has(comp.id) ? 'true' : undefined}
          disabled={!verdict.ok}
          title={verdict.ok ? comp.id : `${comp.id}：尺寸非法`}
          onClick={() => {
            if (verdict.ok) onSelect(comp.id);
          }}
        >
          <span className="nav__name">{comp.id}</span>
          <span className="nav__badge" data-testid="nav-aspect-badge">
            {verdict.ok ? aspectBadge(comp.width, comp.height) : '—'}
          </span>
        </button>
      </li>
    );
  };

  const compositionNotes = React.useMemo(
    () => (activeId ? notes.filter((n) => n.compositionId === activeId) : []),
    [notes, activeId],
  );

  const hitKeys = currentKeys;
  const innermostKey = hitPath.length > 0 ? hitPath[hitPath.length - 1].key : null;

  // 意见角标：只统计原生锚点（旧锚点单独计入「未归属」行）。
  const countsByKey = React.useMemo(() => {
    const map = new Map<string, {open: number; all: number}>();
    for (const note of compositionNotes) {
      const shotId = note.frameAnchor.shotId;
      if (!shotId.startsWith('seq:')) continue;
      const key = shotId.slice('seq:'.length);
      const current = map.get(key) ?? {open: 0, all: 0};
      current.all += 1;
      if (note.status === 'open') current.open += 1;
      map.set(key, current);
    }
    return map;
  }, [compositionNotes]);

  const legacyNotes = React.useMemo(
    () =>
      compositionNotes.filter(
        (n) =>
          !n.frameAnchor.shotId.startsWith('seq:') &&
          n.frameAnchor.shotId === activeId,
      ),
    [compositionNotes, activeId],
  );

  const outlineQuery = searchOutline.trim().toLowerCase();
  const summary = active ? formatCompositionSummary(active) : '';

  const matchesNode = (node: SequenceNode): boolean => {
    if (!outlineQuery) return true;
    return (
      node.name.toLowerCase().includes(outlineQuery) ||
      node.key.toLowerCase().includes(outlineQuery)
    );
  };

  /** 搜索命中时保留祖先链（与 v0.3.0 目录搜索同口径）。 */
  const visibleKeys = React.useMemo(() => {
    if (!outlineQuery) return null;
    const byKey = new Map(sequences.map((n) => [n.key, n]));
    const keep = new Set<string>();
    for (const node of sequences) {
      if (!matchesNode(node)) continue;
      keep.add(node.key);
      let parentKey = node.parentKey;
      while (parentKey) {
        keep.add(parentKey);
        parentKey = byKey.get(parentKey)?.parentKey ?? null;
      }
    }
    return keep;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlineQuery, sequences]);

  const [collapsedSequences, setCollapsedSequences] = React.useState<Set<string>>(new Set());
  const hasVisibleChild = React.useMemo(() => {
    const parents = new Set(
      sequences.map((n) => n.parentKey).filter((k): k is string => k !== null),
    );
    return parents;
  }, [sequences]);

  const outlineRef = React.useRef<HTMLDivElement>(null);
  const lastManualScroll = React.useRef(0);
  React.useEffect(() => {
    if (!innermostKey) return;
    if (Date.now() - lastManualScroll.current < 3000) return;
    const el = outlineRef.current?.querySelector<HTMLElement>(
      '[data-current-innermost="true"]',
    );
    el?.scrollIntoView({block: 'nearest'});
  }, [innermostKey]);

  /** 祖先链是否全部展开（折叠只影响显示，不影响数据）。 */
  const ancestorCollapsed = (node: SequenceNode): boolean => {
    let parentKey = node.parentKey;
    while (parentKey) {
      if (collapsedSequences.has(parentKey)) return true;
      parentKey = sequences.find((n) => n.key === parentKey)?.parentKey ?? null;
    }
    return false;
  };

  const renderSequence = (node: SequenceNode): React.ReactNode => {
    if (visibleKeys && !visibleKeys.has(node.key)) return null;
    if (ancestorCollapsed(node)) return null;
    const hasChildren = hasVisibleChild.has(node.key);
    const expanded = !collapsedSequences.has(node.key);
    const counts = countsByKey.get(node.key) ?? {open: 0, all: 0};
    const isCurrent = hitKeys.has(node.key);
    const isInnermost = node.key === innermostKey;
    return (
      <li key={node.key} className="outline__item">
        <button
          type="button"
          className={`outline__sequence${isCurrent ? ' outline__sequence--current' : ''}${
            node.live ? '' : ' outline__sequence--stale'
          }`}
          data-testid="outline-sequence"
          data-sequence-key={node.key}
          data-depth={node.depth}
          data-live={node.live ? 'true' : 'false'}
          data-current={isCurrent ? 'true' : 'false'}
          data-current-innermost={isInnermost ? 'true' : undefined}
          style={{paddingLeft: 6 + node.depth * 12}}
          title={node.hiddenAncestors.length > 0 ? `隐藏祖先：${node.hiddenAncestors.join(' / ')}` : node.key}
          onClick={() => onSeek(node.absFrom)}
        >
          {hasChildren ? (
            <span
              className="outline__caret"
              data-testid="outline-caret"
              role="presentation"
              onClick={(e) => {
                e.stopPropagation();
                setCollapsedSequences((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.key)) next.delete(node.key);
                  else next.add(node.key);
                  return next;
                });
              }}
            >
              {expanded ? '▾' : '▸'}
            </span>
          ) : (
            <span className="outline__caret" />
          )}
          <span className="outline__label">{node.name}</span>
          <span className="outline__range">
            {node.absFrom}–{node.absFrom + node.absDuration - 1}
          </span>
          {counts.all > 0 && (
            <span className="outline__count" data-testid="outline-count">
              {counts.open}/{counts.all}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <aside
      className="nav"
      data-testid="nav"
      id="nav"
      data-collapsed={collapsed ? 'true' : 'false'}
      style={{display: collapsed ? 'none' : undefined}}
    >
      <div className="nav__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          className={`nav__tab${tab === 'compositions' ? ' nav__tab--active' : ''}`}
          data-testid="nav-tab-compositions"
          aria-selected={tab === 'compositions'}
          onClick={() => onTab('compositions')}
        >
          合成目录
        </button>
        <button
          type="button"
          role="tab"
          className={`nav__tab${tab === 'outline' ? ' nav__tab--active' : ''}`}
          data-testid="nav-tab-outline"
          aria-label="序列 / 分镜"
          aria-selected={tab === 'outline'}
          onClick={() => onTab('outline')}
        >
          序列 / 分镜
        </button>
      </div>

      {tab === 'compositions' ? (
        <>
          <input
            type="search"
            className="nav__search"
            data-testid="nav-search"
            aria-label="搜索合成"
            placeholder="搜索合成"
            value={searchCompositions}
            onChange={(e) => setSearchCompositions(e.target.value)}
          />
          <div className="nav__scroll">
            <ul className="nav__tree">
              {rows.map((row) => {
                const visibleComps = matchingIds
                  ? row.compositions.filter((c) => matchingIds.has(c.id))
                  : row.compositions;
                const visible = matchingIds ? visibleComps.length > 0 : true;
                const expanded = matchingIds ? true : !collapsedFolders.has(row.path);
                return (
                  <li
                    key={row.path}
                    className="nav__folder"
                    data-testid="nav-folder"
                    data-folder-path={row.path}
                    data-expanded={expanded ? 'true' : 'false'}
                    style={{
                      display: visible ? undefined : 'none',
                      paddingLeft: row.depth * 10,
                    }}
                  >
                    <button
                      type="button"
                      className="nav__folder-toggle"
                      data-testid="nav-folder-toggle"
                      aria-expanded={expanded}
                      onClick={() => {
                        setCollapsedFolders((prev) => {
                          const next = new Set(prev);
                          if (next.has(row.path)) next.delete(row.path);
                          else next.add(row.path);
                          return next;
                        });
                      }}
                    >
                      <span className="nav__caret">{expanded ? '▾' : '▸'}</span>
                      <span className="nav__folder-name">{row.name}</span>
                    </button>
                    <ul
                      className="nav__children"
                      style={{display: expanded ? undefined : 'none'}}
                    >
                      {visibleComps.map(renderComposition)}
                      {visibleComps.length === 0 && !matchingIds && (
                        <li className="nav__empty-inline dim">空</li>
                      )}
                    </ul>
                  </li>
                );
              })}
              {rootCompositions
                .filter((comp) => !matchingIds || matchingIds.has(comp.id))
                .map(renderComposition)}
            </ul>
            {matchingIds && matchingIds.size === 0 && (
              <p className="nav__empty dim" data-testid="nav-empty">
                无匹配合成
              </p>
            )}
          </div>
          <div className="nav__summary" data-testid="nav-summary">
            {summary}
          </div>
        </>
      ) : (
        <>
          <input
            type="search"
            className="nav__search"
            data-testid="nav-search"
            aria-label="搜索序列"
            placeholder="搜索序列"
            value={searchOutline}
            onChange={(e) => setSearchOutline(e.target.value)}
          />
          <div
            className="nav__scroll"
            ref={outlineRef}
            onScroll={() => {
              lastManualScroll.current = Date.now();
            }}
          >
            {scan === 'scanning' ? (
              <div className="nav__empty" data-testid="outline-scanning">
                正在扫描序列…
              </div>
            ) : scan === 'unavailable' ? (
              <div className="nav__empty" data-testid="outline-empty" data-reason="unsupported">
                当前 Remotion 版本不支持序列采集，已回退单轨
              </div>
            ) : sequences.length === 0 ? (
              <div className="nav__empty" data-testid="outline-empty" data-reason="no-sequences">
                <p>该合成没有 &lt;Sequence&gt;，按整片审阅</p>
              </div>
            ) : (
              <ul className="outline">
                {sequences.map(renderSequence)}
                {legacyNotes.length > 0 && (
                  <li className="outline__item" data-testid="outline-legacy-notes">
                    <span className="outline__label dim">未归属意见（旧锚点/合成级）</span>
                    <span className="outline__count">
                      {legacyNotes.filter((n) => n.status === 'open').length}/{legacyNotes.length}
                    </span>
                  </li>
                )}
              </ul>
            )}
          </div>
        </>
      )}
    </aside>
  );
};
