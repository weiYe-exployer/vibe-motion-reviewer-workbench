import React from 'react';
import {Internals} from 'remotion';
import type {CompositionInfo, ElementFingerprint, JsxAnchorInput, Note, NoteInput} from '../shared/types.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import type {Timeline} from '../shared/frame-anchor.ts';
import {anchorFromFrame} from '../shared/frame-anchor.ts';
import {pickDefaultComposition, sizeVerdict, aspectBadge, compositionOptionState} from '../shared/composition.ts';
import {
  actAtFrame,
  actLabel,
  nextActTarget,
  nextShotTarget,
  prevActTarget,
  prevShotTarget,
  shotAtFrame,
  shotLabel,
} from '../shared/timeline-nav.ts';
import {Stage, type StageHandle} from './Stage.tsx';
import {Timeline as TimelineBar} from './Timeline.tsx';
import {NotesPanel, type DraftContext} from './NotesPanel.tsx';
import {NavPanel, type FolderInfo, type HarvestedComposition, type NavTab} from './NavPanel.tsx';
import {useNotes} from './useNotes.ts';
import {getMeta, getJsxManifest, registerCompositions, type MetaPayload} from './client.ts';
import {resolveJsxTarget} from './jsx-anchor.ts';
import './styles.css';

type Props = {Root: React.FC};

type Harvest = {
  components: Record<string, React.FC>;
  compositions: HarvestedComposition[];
  folders: FolderInfo[];
};

/**
 * 从 CompositionManager 收割合成组件与元数据（含 defaultProps、目录信息）。
 *
 * 不用 `@remotion/renderer` 的 getCompositions()：它依赖 Studio 的 renderEntry 注入，
 * 我们的自定义 entry 没有那个东西，会报「not a valid Remotion project」。
 *
 * 尺寸按声明原值保留（不再兜底 1920×1080）：非法尺寸必须能在 UI 上被识别并置灰。
 */
function useHarvest(Root: React.FC) {
  const [harvest, setHarvest] = React.useState<Harvest | null>(null);
  const [rootError, setRootError] = React.useState<string | null>(null);

  const Harvester: React.FC = () => {
    const {compositions, folders} = React.useContext(Internals.CompositionManager);
    React.useEffect(() => {
      if (compositions.length === 0) return;
      const components: Record<string, React.FC> = {};
      const list: HarvestedComposition[] = [];
      for (const c of compositions) {
        const raw = c as unknown as {
          id: string;
          width?: number;
          height?: number;
          fps?: number;
          durationInFrames?: number;
          folderName?: string | null;
          parentFolderName?: string | null;
          order?: number | null;
          defaultProps?: Record<string, unknown>;
          component?: unknown;
        };
        if (typeof raw.component === 'function') {
          components[raw.id] = raw.component as React.FC;
        }
        list.push({
          id: raw.id,
          // 保留声明原值：非法尺寸交给 sizeVerdict 判定，不再静默兜底。
          width: raw.width as number,
          height: raw.height as number,
          fps: raw.fps ?? 30,
          durationInFrames: raw.durationInFrames ?? 1,
          folderName: raw.folderName ?? null,
          parentFolderName: raw.parentFolderName ?? null,
          order: raw.order ?? null,
          defaultProps:
            raw.defaultProps && typeof raw.defaultProps === 'object'
              ? (raw.defaultProps as Record<string, unknown>)
              : undefined,
        });
      }
      const folderList: FolderInfo[] = folders.map((f) => ({
        name: f.name,
        parent: f.parent,
        order: f.order,
      }));
      setHarvest({components, compositions: list, folders: folderList});
    }, [compositions, folders]);
    return null;
  };

  const Provider = Internals.CompositionManagerProvider as React.FC<any>;

  const host = React.useMemo(
    () => (
      <Provider
        onlyRenderComposition={null}
        currentCompositionMetadata={null}
        initialCompositions={[]}
        initialCanvasContent={null}
      >
        {/* 错误边界必须在 Provider 之内、Root 之外（实现设计 §3.1.1 / F21）：
            包在 Provider 外会让 Provider 一起卸载、Harvester 拿不到任何合成；
            包在 Root 内则被审工程的非法声明仍会崩掉 Root 自身。 */}
        <RootBoundary onError={setRootError}>
          <Root />
        </RootBoundary>
        <Harvester />
      </Provider>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [Root],
  );

  return {harvest, host, rootError};
}

type RootBoundaryState = {error: string | null};

/**
 * 被审工程渲染期崩溃兜底。
 *
 * Remotion 在渲染 `<Composition>` 时校验宽高，非法值直接抛错（F19）。
 * 没有边界时整棵 React 树卸载 → 白屏。这里只吞掉被审工程的子树，
 * 工作台的合成列表与合法合成照常可用。
 */
class RootBoundary extends React.Component<
  {children: React.ReactNode; onError: (message: string) => void},
  RootBoundaryState
> {
  state: RootBoundaryState = {error: null};

  static getDerivedStateFromError(err: unknown): RootBoundaryState {
    return {error: err instanceof Error ? err.message : String(err)};
  }

  componentDidCatch(err: unknown): void {
    this.props.onError(err instanceof Error ? err.message : String(err));
  }

  render(): React.ReactNode {
    if (this.state.error) return null;
    return this.props.children;
  }
}

export const WorkbenchApp: React.FC<Props> = ({Root}) => {
  const {harvest, host, rootError} = useHarvest(Root);
  const [meta, setMeta] = React.useState<MetaPayload | null>(null);
  const [metaError, setMetaError] = React.useState<string | null>(null);
  const [compositionId, setCompositionId] = React.useState<string | null>(null);
  const [frame, setFrame] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [picking, setPicking] = React.useState(false);
  const [selectedNoteId, setSelectedNoteId] = React.useState<string | null>(null);
  const [draftFingerprint, setDraftFingerprint] = React.useState<ElementFingerprint | null>(null);
  const [draftJsxAnchor, setDraftJsxAnchor] = React.useState<JsxAnchorInput | null>(null);
  const [jsxManifest, setJsxManifest] = React.useState<JsxManifest | null>(null);
  const [pickMessage, setPickMessage] = React.useState<string | null>(null);
  const [navCollapsed, setNavCollapsed] = React.useState(false);
  const [navTab, setNavTab] = React.useState<NavTab>('compositions');
  const stageHandle = React.useRef<StageHandle | null>(null);
  const registered = React.useRef(false);

  // 合成收割完成后注册到服务端（触发时间轴绑定校验）。
  React.useEffect(() => {
    if (!harvest || registered.current) return;
    registered.current = true;
    void (async () => {
      try {
        // 只发送尺寸合法的合成（本地仍列出并置灰非法项，但不污染线协议）。
        const payload: CompositionInfo[] = [];
        for (const c of harvest.compositions) {
          const verdict = sizeVerdict(c.width, c.height);
          if (!verdict.ok) continue;
          payload.push({
            id: c.id,
            width: c.width as number,
            height: c.height as number,
            fps: c.fps,
            durationInFrames: c.durationInFrames,
            folderName: c.folderName,
            ...(c.defaultProps ? {defaultProps: c.defaultProps} : {}),
          });
        }
        await registerCompositions(payload);
      } catch {
        // 注册失败不阻塞浏览；下次刷新会重试。
      }
      try {
        setMeta(await getMeta());
      } catch (err) {
        setMetaError(err instanceof Error ? err.message : String(err));
      }
      // manifest 是附加精度：拿不到就降级为容器锚点，不阻塞。
      setJsxManifest(await getJsxManifest());
    })();
  }, [harvest]);

  const timelines: Record<string, Timeline | null> = meta?.timelines ?? {};
  const timelineSource = meta?.timelineSource ?? {};
  const notesApi = useNotes(timelines, timelineSource, jsxManifest);

  // 默认合成：共享挑选实现（剔除非法尺寸、非 Scene- 优先、-16x9 次序提示）。
  React.useEffect(() => {
    if (!harvest || compositionId) return;
    const def = pickDefaultComposition(harvest.compositions);
    if (def) setCompositionId(def.id);
  }, [harvest, compositionId]);

  const composition = React.useMemo(() => {
    if (!harvest || !compositionId) return null;
    return harvest.compositions.find((c) => c.id === compositionId) ?? null;
  }, [harvest, compositionId]);

  const component = compositionId ? harvest?.components[compositionId] ?? null : null;
  const table = compositionId ? timelines[compositionId] ?? null : null;
  const binding = meta?.timelineBinding ?? 'pending';
  const source = compositionId ? timelineSource[compositionId] : undefined;

  /** 切换合成：两条入口（`<select>` 与导航目录项）共用同一处理函数。 */
  const switchComposition = React.useCallback(
    (id: string) => {
      const next = harvest?.compositions.find((c) => c.id === id) ?? null;
      if (!next || !sizeVerdict(next.width, next.height).ok) return;
      setCompositionId(id);
      setFrame(0);
      setPlaying(false);
      setPicking(false);
      setDraftFingerprint(null);
      setDraftJsxAnchor(null);
      setSelectedNoteId(null);
      setPickMessage(null);
    },
    [harvest],
  );

  const selectedNote = React.useMemo(
    () => notesApi.notes.find((n) => n.id === selectedNoteId) ?? null,
    [notesApi.notes, selectedNoteId],
  );

  const draft: DraftContext | null = React.useMemo(() => {
    if (!compositionId) return null;
    const anchor = anchorFromFrame(frame, compositionId, table, composition?.durationInFrames);
    if (!anchor.ok) return null;
    return {
      compositionId,
      frame,
      frameAnchor: anchor.anchor,
      fingerprint: draftFingerprint,
      jsxAnchorInput: draftJsxAnchor,
    };
  }, [
    compositionId,
    frame,
    table,
    composition?.durationInFrames,
    draftFingerprint,
    draftJsxAnchor,
  ]);

  // 快捷键：Space 播放/暂停，←/→ ±1，Shift ±15，E 点选，Esc 退出点选。
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /input|textarea|select/i.test(target.tagName)) return;
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = (e.shiftKey ? 15 : 1) * (e.key === 'ArrowLeft' ? -1 : 1);
        setPlaying(false);
        setFrame((f) => {
          const max = Math.max(0, (composition?.durationInFrames ?? 1) - 1);
          return Math.min(max, Math.max(0, f + step));
        });
        return;
      }
      if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setPicking((p) => !p);
        setPickMessage(null);
        return;
      }
      if (e.key === 'Escape') {
        setPicking(false);
        setDraftFingerprint(null);
        setPickMessage(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [composition?.durationInFrames]);

  const handlePick = React.useCallback(
    (result: {ok: boolean; el?: Element; fingerprint?: ElementFingerprint; reason?: string}) => {
      if (result.ok && result.fingerprint) {
        setDraftFingerprint(result.fingerprint);
        // 用 manifest 把 DOM 上的 data-vibe-src 解析成定义引用（只送 ID + 实例，
        // 服务端还会用同一份 manifest 复核）。
        const target = resolveJsxTarget(result.el ?? null, result.fingerprint, jsxManifest);
        setDraftJsxAnchor(
          target ? {definitionId: target.definitionId, instance: target.instance} : null,
        );
        setPickMessage(null);
        return;
      }
      setDraftFingerprint(null);
      setDraftJsxAnchor(null);
      setPickMessage(
        result.reason === 'only-background'
          ? '此处只有铺满画面的背景，请选择前景元素'
          : '此处没有可选元素',
      );
    },
    [jsxManifest],
  );

  /**
   * 选中一条意见：只设置选中态。
   *
   * 决策 4：选中历史/既有意见**不得**把它的指纹写进新建草稿——旧指纹、旧实例、
   * 旧帧都不能被带入「新建意见」。草稿只由点选画面或整帧意见产生。
   */
  const handleSelectNote = React.useCallback((note: Note) => {
    setSelectedNoteId(note.id);
  }, []);

  /** 点时间轴刻度：选中该条**并跳到它的帧**（刻度的语义就是「跳到这条意见」）。 */
  const handlePickNoteFromTimeline = React.useCallback(
    (note: Note) => {
      setPlaying(false);
      setSelectedNoteId(note.id);
      // 与列表入口保持同一口径：只有待办闭环（open / fixed）且帧锚有效时才跳帧；
      // 历史终态与失效帧锚不自动跳，避免落到另一幕被当成原目标。
      const frame = notesApi.frameResolutionOf(note);
      const inLoop = note.status === 'open' || note.status === 'fixed';
      if (inLoop && frame.autoJump) setFrame(note.frameAnchor.absoluteFrame);
    },
    [notesApi],
  );

  const createNote = React.useCallback(
    async (input: NoteInput) => {
      await notesApi.create(input);
      setDraftFingerprint(null);
      setDraftJsxAnchor(null);
    },
    [notesApi],
  );

  const seekTo = React.useCallback((f: number) => {
    setPlaying(false);
    setFrame(f);
  }, []);

  if (!harvest || !composition) {
    return (
      <>
        <div className="harvest-host" aria-hidden>
          {host}
        </div>
        <div className="boot">
          <div className="boot__spinner" />
          <p>{harvest ? '正在选择合成…' : '正在装载项目组件…'}</p>
          {metaError && <p className="boot--error">{metaError}</p>}
        </div>
      </>
    );
  }

  const size = sizeVerdict(composition.width, composition.height);
  const viewComposition = composition as unknown as CompositionInfo;

  const currentShot = shotAtFrame(table, frame);
  const currentAct = actAtFrame(table, frame);
  const currentShotId = currentShot?.shotId ?? null;

  const canJump = table !== null;
  const jumpTitle = canJump ? undefined : '该合成无可用时间轴';
  const prevAct = canJump ? prevActTarget(table, frame) : null;
  const nextAct = canJump ? nextActTarget(table, frame) : null;
  const prevShot = canJump ? prevShotTarget(table, frame) : null;
  const nextShot = canJump ? nextShotTarget(table, frame) : null;

  const breadcrumbAct = !canJump
    ? '无时间轴'
    : currentShot
      ? currentShot.actId === null
        ? '未分幕'
        : actLabel(currentAct ?? {actId: currentShot.actId, start: 0, durationInFrames: 0})
      : currentAct
        ? actLabel(currentAct)
        : '—';
  const breadcrumbShot = !canJump ? '—' : currentShot ? shotLabel(currentShot) : '镜头外';

  return (
    <div className="app">
      <div className="harvest-host" aria-hidden>
        {host}
      </div>

      <header className="topbar">
        <button
          type="button"
          className="topbar__nav-toggle"
          data-testid="nav-toggle"
          aria-expanded={!navCollapsed}
          aria-controls="nav"
          title={navCollapsed ? '展开导航' : '收起导航'}
          onClick={() => setNavCollapsed((v) => !v)}
        >
          ☰
        </button>

        <div className="topbar__brand">
          <span className="topbar__dot" />
          审阅工作台
          <span className="topbar__project">{meta?.projectName ?? ''}</span>
        </div>

        <label className="topbar__field">
          合成
          <select
            data-testid="composition-select"
            value={compositionId ?? ''}
            onChange={(e) => switchComposition(e.target.value)}
          >
            {harvest.compositions.map((c) => {
              const state = compositionOptionState(c);
              return (
                <option key={c.id} value={c.id} disabled={state.disabled}>
                  {c.id} · {String(c.width)}×{String(c.height)} · {c.durationInFrames}f
                  {state.suffix}
                </option>
              );
            })}
          </select>
        </label>

        <div className="topbar__breadcrumb" data-testid="breadcrumb">
          <span data-testid="breadcrumb-composition">{composition.id}</span>
          <span className="topbar__badge" data-testid="breadcrumb-aspect">
            {size.ok ? aspectBadge(composition.width, composition.height) : '—'}
          </span>
          <span className="dim" data-testid="breadcrumb-size">
            {String(composition.width)}×{String(composition.height)}
          </span>
          <span className="topbar__sep">/</span>
          <span data-testid="breadcrumb-act">{breadcrumbAct}</span>
          <span className="topbar__sep">/</span>
          <span data-testid="breadcrumb-shot">{breadcrumbShot}</span>
        </div>

        <div className="topbar__readout">
          <span className="mono" data-testid="frame-readout">
            {frame}
          </span>
          <span className="dim">/ {composition.durationInFrames}</span>
          <span className="mono timecode">{timecode(frame, composition.fps)}</span>
          <span className="dim">{composition.fps}fps</span>
        </div>
      </header>

      {rootError && (
        <div className="banner banner--error" data-testid="render-error-banner" role="status">
          被审工程有合成声明非法，已跳过其渲染：{rootError}
        </div>
      )}

      {meta && <TimelineBanner binding={binding} source={source} errors={meta.timelineErrors} compositionId={compositionId} />}

      <main className="main">
        <NavPanel
          compositions={harvest.compositions}
          folders={harvest.folders}
          activeId={compositionId}
          onSelect={switchComposition}
          table={table}
          timelineSource={source}
          timelineErrors={compositionId ? meta?.timelineErrors?.[compositionId] : undefined}
          frame={frame}
          notes={notesApi.notes}
          onSeek={seekTo}
          collapsed={navCollapsed}
          tab={navTab}
          onTab={setNavTab}
        />

        <Stage
          key={composition.id}
          component={component}
          composition={viewComposition}
          frame={frame}
          playing={playing}
          picking={picking && size.ok}
          onFrame={setFrame}
          onPlaying={setPlaying}
          onPick={handlePick}
          onStageReady={(handle) => {
            stageHandle.current = handle;
          }}
          selectedBox={
            selectedNote?.compositionId === composition.id && selectedNote.fingerprint
              ? selectedNote.fingerprint.bbox
              : draftFingerprint?.bbox ?? null
          }
        />
        <NotesPanel
          composition={viewComposition}
          notes={notesApi.notes}
          selectedId={selectedNoteId}
          anchorOf={notesApi.anchorOf}
          frameResolutionOf={notesApi.frameResolutionOf}
          resolutionOf={notesApi.resolutionOf}
          draft={draft}
          jsxManifest={jsxManifest}
          currentShotId={currentShotId}
          hasTimeline={table !== null}
          onSelect={handleSelectNote}
          onCreate={createNote}
          onUpdate={async (input) => {
            await notesApi.update(input);
          }}
          onDelete={async (id) => {
            await notesApi.remove(id);
            setSelectedNoteId((current) => (current === id ? null : current));
          }}
          onHandoff={async (id, revision) => {
            await notesApi.handoff(id, revision);
          }}
          onWithdraw={async (id, revision) => {
            await notesApi.withdraw(id, revision);
          }}
          onSupersede={async (id, by, revision) => {
            await notesApi.supersede(id, by, revision);
          }}
          onReopen={async (id, revision) => {
            await notesApi.reopen(id, revision);
          }}
          onSeek={seekTo}
        />
      </main>

      <footer className="transport">
        <div className="transport__controls" data-testid="transport">
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-first"
            onClick={() => seekTo(0)}
            title="第一帧"
          >
            ⏮
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-prev-frame"
            onClick={() => seekTo(Math.max(0, frame - 1))}
            title="上一帧（←）"
          >
            ◀
          </button>
          <button
            type="button"
            className="btn btn--primary"
            data-testid="btn-play"
            onClick={() => setPlaying((p) => !p)}
            title="播放/暂停（Space）"
          >
            {playing ? '暂停' : '播放'}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-next-frame"
            onClick={() => seekTo(Math.min(composition.durationInFrames - 1, frame + 1))}
            title="下一帧（→）"
          >
            ▶
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-last"
            onClick={() => seekTo(composition.durationInFrames - 1)}
            title="最后一帧"
          >
            ⏭
          </button>

          <span className="transport__divider" />

          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-prev-act"
            disabled={prevAct === null}
            title={jumpTitle ?? '上一幕'}
            onClick={() => prevAct !== null && seekTo(prevAct)}
          >
            ⏮幕
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-next-act"
            disabled={nextAct === null}
            title={jumpTitle ?? '下一幕'}
            onClick={() => nextAct !== null && seekTo(nextAct)}
          >
            幕⏭
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-prev-shot"
            disabled={prevShot === null}
            title={jumpTitle ?? '上一镜'}
            onClick={() => prevShot !== null && seekTo(prevShot)}
          >
            ⏮镜
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            data-testid="btn-next-shot"
            disabled={nextShot === null}
            title={jumpTitle ?? '下一镜'}
            onClick={() => nextShot !== null && seekTo(nextShot)}
          >
            镜⏭
          </button>

          <span className="transport__divider" />

          <button
            type="button"
            className={`btn ${picking ? 'btn--active' : 'btn--ghost'}`}
            data-testid="btn-pick"
            aria-pressed={picking}
            disabled={!size.ok}
            onClick={() => {
              setPicking((p) => !p);
              setPickMessage(null);
            }}
            title={size.ok ? '点选模式（E）' : '该合成尺寸非法，无法点选'}
          >
            点选 {picking ? '开' : '关'}
          </button>
          {pickMessage && <span className="transport__hint">{pickMessage}</span>}
        </div>

        <TimelineBar
          composition={viewComposition}
          frame={frame}
          table={table}
          notes={notesApi.notes}
          onSeek={seekTo}
          onPickNote={handlePickNoteFromTimeline}
        />
      </footer>
    </div>
  );
};

const TimelineBanner: React.FC<{
  binding: string;
  source: string | undefined;
  errors: Record<string, string[]>;
  compositionId: string | null;
}> = ({binding, source, errors, compositionId}) => {
  if (binding === 'pending') {
    return (
      <div className="banner banner--pending" data-testid="timeline-banner">
        时间轴校验中（等待合成元数据）
      </div>
    );
  }
  if (source === 'invalid' && compositionId) {
    return (
      <div className="banner banner--error" data-testid="timeline-banner">
        该合成时间轴无效：{(errors[compositionId] ?? []).join('；')}
      </div>
    );
  }
  if (source === 'none') {
    return (
      <div className="banner banner--info" data-testid="timeline-banner">
        该合成无镜头表：意见只锚定到合成 + 绝对帧，改动后无法自动复核
      </div>
    );
  }
  return null;
};

function timecode(frame: number, fps: number): string {
  const totalSeconds = frame / fps;
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  const f = Math.floor(frame % fps);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(2, '0')}`;
}
