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
import type {Timeline} from '../shared/frame-anchor.ts';
import {aspectBadge, formatCompositionSummary, sizeVerdict} from '../shared/composition.ts';
import {
  actAtFrame,
  actLabel,
  groupShotsByAct,
  shotAtFrame,
  shotLabel,
} from '../shared/timeline-nav.ts';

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
  table: Timeline | null;
  timelineSource: 'file' | 'none' | 'invalid' | undefined;
  timelineErrors: string[] | undefined;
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
  table,
  timelineSource,
  timelineErrors,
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

  const currentShot = table ? shotAtFrame(table, frame) : null;
  const currentAct = table ? actAtFrame(table, frame) : null;
  const currentActId = currentAct?.actId ?? null;

  // 当前幕变化时展开一次（之后尊重用户手动折叠）。
  const lastActRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (currentActId === null || lastActRef.current === currentActId) return;
    lastActRef.current = currentActId;
    setCollapsedActs((prev) => {
      const next = new Set(prev);
      next.delete(`act:${currentActId}`);
      return next;
    });
  }, [currentActId]);

  const outlineRef = React.useRef<HTMLDivElement>(null);
  const lastManualScroll = React.useRef(0);
  const currentShotId = currentShot?.shotId ?? null;
  React.useEffect(() => {
    if (!currentShotId) return;
    if (Date.now() - lastManualScroll.current < 3000) return;
    const el = outlineRef.current?.querySelector<HTMLElement>('[data-current="true"]');
    el?.scrollIntoView({block: 'nearest'});
  }, [currentShotId]);

  const compositionNotes = React.useMemo(
    () => (activeId ? notes.filter((n) => n.compositionId === activeId) : []),
    [notes, activeId],
  );

  const shotCount = React.useCallback(
    (shotId: string) => countNotes(compositionNotes.filter((n) => n.frameAnchor.shotId === shotId)),
    [compositionNotes],
  );

  const unassignedNotes = React.useMemo(() => {
    if (!activeId || !table) return [];
    const compositionLevel = compositionNotes.filter((n) => n.frameAnchor.shotId === activeId);
    return compositionLevel.filter(
      (n) =>
        !table.acts.some(
          (act) =>
            n.frameAnchor.absoluteFrame >= act.start &&
            n.frameAnchor.absoluteFrame < act.start + act.durationInFrames,
        ),
    );
  }, [compositionNotes, activeId, table]);

  const actCount = React.useCallback(
    (actId: number, shotIds: string[]) => {
      const inShots = shotIds.reduce((sum, id) => sum + shotCount(id).all, 0);
      const openInShots = shotIds.reduce((sum, id) => sum + shotCount(id).open, 0);
      const act = table?.acts.find((a) => a.actId === actId);
      const compositionLevel = act
        ? compositionNotes.filter(
            (n) =>
              n.frameAnchor.shotId === activeId &&
              n.frameAnchor.absoluteFrame >= act.start &&
              n.frameAnchor.absoluteFrame < act.start + act.durationInFrames,
          )
        : [];
      return {open: openInShots + countNotes(compositionLevel).open, all: inShots + compositionLevel.length};
    },
    [shotCount, compositionNotes, activeId, table],
  );

  const outlineQuery = searchOutline.trim().toLowerCase();
  const summary = active ? formatCompositionSummary(active) : '';

  const matchesOutline = (label: string, id: string): boolean => {
    if (!outlineQuery) return true;
    return label.toLowerCase().includes(outlineQuery) || id.toLowerCase().includes(outlineQuery);
  };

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

  const outlineGroups = table ? groupShotsByAct(table) : [];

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
          aria-selected={tab === 'outline'}
          onClick={() => onTab('outline')}
        >
          分幕 / 分镜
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
            aria-label="搜索幕与镜头"
            placeholder="搜索幕与镜头"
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
            {timelineSource === 'invalid' ? (
              <div className="nav__empty" data-testid="outline-empty" data-reason="invalid">
                <p>该合成时间轴无效</p>
                {(timelineErrors ?? []).slice(0, 3).map((err, i) => (
                  <p key={i} className="dim">
                    {err}
                  </p>
                ))}
              </div>
            ) : !table ? (
              <div className="nav__empty" data-testid="outline-empty" data-reason="none">
                <p>该合成无 timeline.json：只能按帧审阅</p>
                {compositionNotes.length > 0 && (
                  <p className="dim">合成级意见 {compositionNotes.length} 条</p>
                )}
              </div>
            ) : (
              <ul className="outline">
                {outlineGroups.map((group) => {
                  if (group.act === null) {
                    const shots = group.shots.filter((shot) =>
                      matchesOutline(shotLabel(shot), shot.shotId),
                    );
                    if (outlineQuery && shots.length === 0) return null;
                    const expanded = !collapsedActs.has('unassigned');
                    return (
                      <li
                        key="__unassigned"
                        className="outline__group"
                        data-testid="outline-unassigned"
                      >
                        <div
                          className="outline__act outline__act--unassigned"
                          aria-expanded={expanded}
                          onClick={() =>
                            setCollapsedActs((prev) => {
                              const next = new Set(prev);
                              if (next.has('unassigned')) next.delete('unassigned');
                              else next.add('unassigned');
                              return next;
                            })
                          }
                        >
                          <span className="outline__label">未分幕</span>
                          <span className="outline__range">{rangeOf(group.shots)}</span>
                        </div>
                        <ul
                          className="outline__shots"
                          style={{display: expanded ? undefined : 'none'}}
                        >
                          {shots.map((shot) => renderShot(shot, null))}
                        </ul>
                      </li>
                    );
                  }

                  const act = group.act;
                  const actMatches = matchesOutline(actLabel(act), String(act.actId));
                  const shots = actMatches
                    ? group.shots
                    : group.shots.filter((shot) => matchesOutline(shotLabel(shot), shot.shotId));
                  if (outlineQuery && !actMatches && shots.length === 0) return null;
                  const key = `act:${act.actId}`;
                  const expanded = !collapsedActs.has(key);
                  const counts = actCount(act.actId, group.shots.map((s) => s.shotId));
                  return (
                    <li key={key} className="outline__group">
                      <div
                        className={`outline__act${currentActId === act.actId ? ' outline__act--current' : ''}`}
                        data-testid="outline-act"
                        data-act-id={act.actId}
                        data-current={currentActId === act.actId ? 'true' : 'false'}
                        aria-expanded={expanded}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          onSeek(act.start);
                          setCollapsedActs((prev) => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          });
                        }}
                      >
                        <span className="outline__label">{actLabel(act)}</span>
                        <span className="outline__range">
                          {act.start}–{act.start + act.durationInFrames - 1}
                        </span>
                        {counts.all > 0 && (
                          <span className="outline__count" data-testid="outline-count">
                            {counts.open}/{counts.all}
                          </span>
                        )}
                        <ul
                          className="outline__shots"
                          style={{display: expanded ? undefined : 'none'}}
                        >
                          {shots.map((shot) => renderShot(shot, act.actId))}
                        </ul>
                      </div>
                    </li>
                  );
                })}
                {unassignedNotes.length > 0 && (
                  <li className="outline__group" data-testid="outline-unassigned-notes">
                    <span className="outline__label dim">未归属合成级意见</span>
                    <span className="outline__count" data-testid="outline-count">
                      {countNotes(unassignedNotes).open}/{unassignedNotes.length}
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

  function renderShot(
    shot: {shotId: string; start: number; durationInFrames: number; actId: number | null; label?: string},
    actId: number | null,
  ): React.ReactNode {
    const isCurrent = currentShot?.shotId === shot.shotId;
    const counts = shotCount(shot.shotId);
    return (
      <li key={shot.shotId} className="outline__item">
        <button
          type="button"
          className={`outline__shot${isCurrent ? ' outline__shot--current' : ''}`}
          data-testid="outline-shot"
          data-shot-id={shot.shotId}
          data-act-id={actId === null ? '' : actId}
          data-current={isCurrent ? 'true' : 'false'}
          onClick={(e) => {
            e.stopPropagation();
            onSeek(shot.start);
          }}
        >
          <span className="outline__label">{shotLabel(shot)}</span>
          <span className="outline__range">
            {shot.start}–{shot.start + shot.durationInFrames - 1}
          </span>
          {counts.all > 0 && (
            <span className="outline__count" data-testid="outline-count">
              {counts.open}/{counts.all}
            </span>
          )}
        </button>
      </li>
    );
  }
};

function rangeOf(shots: Array<{start: number; durationInFrames: number}>): string {
  if (shots.length === 0) return '—';
  const first = shots[0];
  const last = shots[shots.length - 1];
  return `${first.start}–${last.start + last.durationInFrames - 1}`;
}

function countNotes(list: Note[]): {open: number; all: number} {
  return {open: list.filter((n) => n.status === 'open').length, all: list.length};
}
