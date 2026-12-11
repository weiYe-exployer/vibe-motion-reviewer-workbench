import React from 'react';
import {Player, PlayerInternals, type PlayerRef} from '@remotion/player';
import type {Box, CompositionInfo, ElementFingerprint} from '../shared/types.ts';
import {compositionToViewport, type Rect} from '../shared/geometry.ts';
import {pickAt, compositionBoxOf, type PickContext, type PickResult} from './fingerprint.ts';
import {isValidCompositionSize} from '../shared/composition.ts';
import type {RawSequence} from '../shared/sequence-tree.ts';
import {sourceLocationOf} from './source-location.ts';

const MIN_BOX_PX = 8;

/** 观察者 context 是 Player 内部 API（设计 §3.2）：能力探测失败时整体降级。 */
const TimelineSequenceObserverContext = (
  PlayerInternals as unknown as {
    TimelineSequenceObserverContext?: React.Context<
      ((sequences: unknown[]) => void) | null
    >;
  }
).TimelineSequenceObserverContext;

export type PlaybackRate = 0.5 | 1 | 1.5 | 2;

export const PLAYBACK_RATES: readonly PlaybackRate[] = [0.5, 1, 1.5, 2];

/** 播控区间：闭区间，直接透传 Player 的 `inFrame` / `outFrame`。 */
export type PlaybackRange = {inFrame: number; outFrame: number} | null;

export type StageHandle = {
  /** 舞台内容框的视口矩形；未挂载时返回 null。 */
  getStageRect: () => Rect | null;
  pauseAndSeek: (frame: number) => void;
};

type Props = {
  component: React.FC<any> | null;
  composition: CompositionInfo;
  frame: number;
  playing: boolean;
  picking: boolean;
  onFrame: (f: number) => void;
  onPlaying: (p: boolean) => void;
  onPick: (result: PickResult) => void;
  /** 用于外部（意见列表）定位到某条意见的包围盒。 */
  onStageReady?: (handle: StageHandle) => void;
  /** 已选中元素的组合坐标包围盒，用于画选中框。 */
  selectedBox?: Box | null;
  /** 倍速（R11-PLAYER-01）：白名单值，直接透传 `<Player playbackRate>`。 */
  playbackRate?: PlaybackRate;
  /** 全局循环（R11-PLAYER-02）。 */
  loop?: boolean;
  /** 区间循环（R11-PLAYER-02）：闭区间，null = 全片。 */
  range?: PlaybackRange;
  /** 静音（R11-PLAYER-03）：仅挂载时生效，运行期用 `mute()/unmute()`。 */
  muted?: boolean;
  /** 序列观察者快照回调（R11-SEQ-01）；必须是稳定引用。 */
  onSequences?: (sequences: RawSequence[]) => void;
  /** 能力探测失败（观察者 context 不存在）。 */
  onSequencesUnavailable?: () => void;
  /** 扫描期间禁用点选。 */
  scanning?: boolean;
  /** 扫描进度（Stage 独占扫描；App 只负责展示与禁用）。 */
  onScanProgress?: (progress: {
    scanned: number;
    total: number;
    done: boolean;
    skipped: boolean;
  }) => void;
  /** 静音状态同步（`mutechange` 事件，含外部改变）。 */
  onMutedChange?: (muted: boolean) => void;
};

/**
 * 舞台：Player 渲染 + 点选命中层（R2 / R3）。
 *
 * 命中层只在 `stage__frame` 内、`z-index` 高于 Player，且 `pointer-events: auto`；
 * 它不覆盖 footer 时间轴（R2-COMP-10）。开启点选时拦截事件，避免触发项目自身 onClick。
 */
export const Stage: React.FC<Props> = ({
  component,
  composition,
  frame,
  playing,
  picking,
  onFrame,
  onPlaying,
  onPick,
  onStageReady,
  selectedBox,
  playbackRate = 1,
  loop = false,
  range = null,
  muted = true,
  onSequences,
  onSequencesUnavailable,
  scanning = false,
  onScanProgress,
  onMutedChange,
}) => {
  const playerRef = React.useRef<PlayerRef>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({w: 0, h: 0});
  const [hover, setHover] = React.useState<Box | null>(null);

  const sizeOk = isValidCompositionSize(composition.width, composition.height);

  // 保持宽高比，用浮点尺寸（不做 floor，避免比例误差）。
  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (!sizeOk) {
      setBox({w: 0, h: 0});
      return;
    }
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setBox({w: 0, h: 0});
        return;
      }
      const scale = Math.min(rect.width / composition.width, rect.height / composition.height);
      setBox({w: composition.width * scale, h: composition.height * scale});
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [composition.width, composition.height, sizeOk]);

  const stageRect = React.useCallback((): Rect | null => {
    const el = frameRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {left: rect.left, top: rect.top, width: rect.width, height: rect.height};
  }, []);

  /**
   * 我们主动 seek 的目标帧；`null` 表示没有在途 seek。
   *
   * Player 的 `seekTo()` 是异步提交的（内部走 React state），紧随其后的
   * `frameupdate` 可能是**上一次** seek 的旧值。若把这个回声当成新帧上报给 App，
   * App 的 `frame` 会被旧值覆盖，下一次 effect 又把 Player 拽回去，
   * 形成 seek ↔ echo 的永久振荡（快速连按方向键或拖动时表现为帧号来回跳、
   * 拖拽结果被回滚）。因此：在途 seek 期间忽略所有回声，只有回声等于目标帧
   * 才解除在途标记；播放开始时也清除，避免旧标记吞掉播放帧。
   */
  const pendingSeekRef = React.useRef<number | null>(null);

  // 在点击处理函数中确立目标，不等 React 提交 playing/frame。
  // 否则，点击后到 effect 执行前到达的旧播放帧会覆盖新目标。
  const pauseAndSeek = React.useCallback((target: number) => {
    const p = playerRef.current;
    if (!p) return;
    pendingSeekRef.current = target;
    p.pause();
    p.seekTo(target);
  }, []);

  React.useEffect(() => {
    onStageReady?.({getStageRect: stageRect, pauseAndSeek});
  }, [onStageReady, stageRect, pauseAndSeek]);

  // 外部 frame 变化 → seek（拖时间轴 / 快捷键 / 点刻度）。
  React.useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    if (playing) return;
    if (p.getCurrentFrame() === frame) return;
    pendingSeekRef.current = frame;
    p.seekTo(frame);
  }, [frame, playing]);

  // Player 自身帧变化 → 上报。
  React.useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    const onFrameUpdate = (e: {detail: {frame: number}}) => {
      const pending = pendingSeekRef.current;
      if (pending !== null) {
        if (e.detail.frame === pending) pendingSeekRef.current = null;
        return;
      }
      onFrame(e.detail.frame);
    };
    const onPlay = () => onPlaying(true);
    const onPause = () => onPlaying(false);
    const onEnded = () => onPlaying(false);
    p.addEventListener('frameupdate', onFrameUpdate as any);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    p.addEventListener('ended', onEnded);
    return () => {
      p.removeEventListener('frameupdate', onFrameUpdate as any);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
      p.removeEventListener('ended', onEnded);
    };
  }, [onFrame, onPlaying]);

  React.useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    // 播放期间不再有「在途 seek」：不清掉的话，暂停时残留的标记会吞掉播放帧。
    if (playing) pendingSeekRef.current = null;
    if (playing) p.play();
    else p.pause();
  }, [playing]);

  // ---- 序列采集（R11-SEQ-01）：观察者快照 + 一次受控全帧扫描 ----

  // 快照与扫描共用同一份最新值；用 ref 保证稳定回调不会因为重渲染而重订阅。
  const snapshotRef = React.useRef<RawSequence[]>([]);
  const onSequencesRef = React.useRef(onSequences);
  onSequencesRef.current = onSequences;
  const scanProgressRef = React.useRef(onScanProgress);
  scanProgressRef.current = onScanProgress;
  const scanAbortRef = React.useRef<{skipped: boolean}>({skipped: false});
  const scanningRef = React.useRef(false);

  const observerMissing = TimelineSequenceObserverContext === undefined;
  React.useEffect(() => {
    if (observerMissing) onSequencesUnavailable?.();
  }, [observerMissing, onSequencesUnavailable]);

  /**
   * 观察者回调必须是稳定引用：Player 内部用
   * `useLayoutEffect([onTimelineSequenceChange, registry])` 订阅，引用变化会重订阅。
   */
  const handleSequences = React.useCallback((sequences: RawSequence[]) => {
    snapshotRef.current = sequences;
    onSequencesRef.current?.(sequences);
    // 扫描期间的每次快照也计入进度（逐帧 seek 会触发新的挂载/注册）。
    if (scanningRef.current) collectCurrentFrame();
  }, []);

  const collectedRef = React.useRef<Map<string, RawSequence>>(new Map());
  const collectCurrentFrame = React.useCallback(() => {
    for (const sequence of snapshotRef.current) {
      if (typeof sequence.id === 'string') collectedRef.current.set(sequence.id, sequence);
    }
  }, []);

  /**
   * 切换合成（Stage 因 `key` 重挂载）后把播放头从 0 走到 `durationInFrames - 1`，
   * 逐帧让出，收集每一帧的挂载结果。扫描结束回到 0。
   *
   * 上限与超时（设计 §3.4）：用户按「跳过」或超时（`max(2000ms, 帧数 × 8ms)`）后停止，
   * 剩余序列靠实时快照继续补齐。
   */
  const [scan, setScan] = React.useState<{scanned: number; total: number; done: boolean}>({
    scanned: 0,
    total: composition.durationInFrames,
    done: false,
  });

  React.useEffect(() => {
    if (observerMissing || !component) {
      setScan({scanned: composition.durationInFrames, total: composition.durationInFrames, done: true});
      return;
    }
    const p = playerRef.current;
    if (!p) return;
    let cancelled = false;
    scanAbortRef.current = {skipped: false};
    scanningRef.current = true;
    collectedRef.current = new Map();
    const total = composition.durationInFrames;
    const deadline = Date.now() + Math.max(2000, total * 8);
    setScan({scanned: 0, total, done: false});

    const finish = (skipped: boolean) => {
      if (cancelled) return;
      scanningRef.current = false;
      p.seekTo(0);
      pendingSeekRef.current = 0;
      // 把扫描累积的节点一次性并入目录（避免逐帧 setState 抖动）。
      onSequencesRef.current?.([...collectedRef.current.values()]);
      setScan({scanned: total, total, done: true});
      scanProgressRef.current?.({scanned: total, total, done: true, skipped});
    };

    void (async () => {
      for (let f = 0; f < total; f++) {
        if (cancelled) return;
        if (scanAbortRef.current.skipped) {
          finish(true);
          return;
        }
        if (Date.now() > deadline) {
          finish(true);
          return;
        }
        pendingSeekRef.current = f;
        p.seekTo(f);
        // 让 React 提交这一帧的挂载与注册。
        await Promise.resolve();
        if (f % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        collectCurrentFrame();
        if (f % 8 === 0 || f === total - 1) {
          setScan({scanned: f + 1, total, done: false});
          scanProgressRef.current?.({scanned: f + 1, total, done: false, skipped: false});
        }
      }
      finish(false);
    })();

    return () => {
      cancelled = true;
      scanningRef.current = false;
    };
    // 只在 Stage 挂载（切合成）时扫描一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observerMissing]);

  const skipScan = React.useCallback(() => {
    scanAbortRef.current.skipped = true;
  }, []);

  // ---- 播控：倍速 / 循环 / 区间 / 静音 ----

  // `initiallyMuted` 只在挂载时生效（F23）：运行期必须走 ref。
  React.useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    if (muted) p.mute();
    else p.unmute();
  }, [muted]);

  React.useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    const onMuteChange = (e: {detail: {isMuted: boolean}}) => onMutedChange?.(e.detail.isMuted);
    p.addEventListener('mutechange', onMuteChange as any);
    return () => p.removeEventListener('mutechange', onMuteChange as any);
  }, [onMutedChange]);

    const buildContext = React.useCallback((): PickContext | null => {
    const rect = stageRect();
    const root = frameRef.current;
    if (!rect || !root) return null;
    return {
      stageRect: rect,
      comp: {width: composition.width, height: composition.height},
      stageRoot: root,
      isOwnChrome: (el) => Boolean(el.closest('[data-vibe-chrome="true"]')),
      locateSource: sourceLocationOf,
    };
  }, [composition.width, composition.height, stageRect]);

  const handleMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!picking) return;
      const ctx = buildContext();
      if (!ctx) return;
      const result = pickAt(e.clientX, e.clientY, ctx);
      setHover(result.ok ? compositionBoxOf(result.el, ctx) : null);
    },
    [picking, buildContext],
  );

  const handleLeave = React.useCallback(() => setHover(null), []);

  /**
   * 原生 `click` 事件的 `clientX/Y` 会被取整到整数 CSS 像素（Chromium 实测：
   * pointerdown 773.65 → click 773）。舞台缩小时，3px 描边在屏幕上只有约 1px，
   * 取整足以让点选落到描边外。因此在 pointerdown 时记下**亚像素**坐标，
   * 点击命中优先使用它；没有 pointerdown 记录时退回事件坐标。
   */
  const downPointRef = React.useRef<{x: number; y: number} | null>(null);

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    downPointRef.current = {x: e.clientX, y: e.clientY};
  }, []);

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!picking) return;
      e.preventDefault();
      e.stopPropagation();
      const ctx = buildContext();
      if (!ctx) return;
      const point = downPointRef.current ?? {x: e.clientX, y: e.clientY};
      downPointRef.current = null;
      onPick(pickAt(point.x, point.y, ctx));
    },
    [picking, buildContext, onPick],
  );

  // 观察者 Provider：context 缺失时退化成透明包裹，不抛错（设计 §3.2 能力探测）。
  const ObserverProvider = observerMissing
    ? null
    : (TimelineSequenceObserverContext as unknown as {
        Provider: React.ComponentType<{
          value: ((sequences: unknown[]) => void) | null;
          children: React.ReactNode;
        }>;
      }).Provider;
  const observerValue = observerMissing
    ? null
    : (handleSequences as unknown as (sequences: unknown[]) => void);
  const withObserver = (node: React.ReactNode): React.ReactNode =>
    ObserverProvider ? <ObserverProvider value={observerValue}>{node}</ObserverProvider> : node;

  const scanningOverlay = !scan.done ? (
    <div className="sequence-scan" data-testid="sequence-scan" data-vibe-chrome="true">
      <div className="sequence-scan__text">
        正在扫描序列 {Math.min(scan.scanned, scan.total)}/{scan.total}
      </div>
      <button
        type="button"
        className="btn btn--ghost sequence-scan__skip"
        data-testid="sequence-scan-skip"
        onClick={skipScan}
      >
        跳过
      </button>
    </div>
  ) : null;

  const overlay = (target: Box | null, className: string, testid: string) => {
    const rect = stageRect();
    if (!target || !rect || box.w <= 0 || box.h <= 0) return null;
    const origin = compositionToViewport(target.x, target.y, rect, {
      width: composition.width,
      height: composition.height,
    });
    const scaleX = rect.width / composition.width;
    const scaleY = rect.height / composition.height;
    const rawW = target.width * scaleX;
    const rawH = target.height * scaleY;
    // 极小元素：框不小于 8 CSS px，以真实包围盒中心为锚向四周扩展。
    // 落盘 bbox 不变，只有覆盖层放大，并用 data-min-clamped 区分。
    const clamped = rawW < MIN_BOX_PX || rawH < MIN_BOX_PX;
    const w = Math.max(rawW, MIN_BOX_PX);
    const h = Math.max(rawH, MIN_BOX_PX);
    return (
      <div
        className={className}
        data-testid={testid}
        data-min-clamped={clamped ? 'true' : undefined}
        data-vibe-chrome="true"
        style={{
          left: origin.x - rect.left - (w - rawW) / 2,
          top: origin.y - rect.top - (h - rawH) / 2,
          width: w,
          height: h,
        }}
      />
    );
  };

  if (!sizeOk) {
    return (
      <div className="stage" ref={wrapRef}>
        <div className="stage__invalid" data-testid="stage-invalid-size">
          该合成尺寸非法：{String(composition.width)}×{String(composition.height)}
        </div>
      </div>
    );
  }

  if (!component) {
    return (
      <div className="stage" ref={wrapRef}>
        <div className="stage__missing">该合成没有可渲染的组件</div>
      </div>
    );
  }

  return (
    <div className="stage" ref={wrapRef}>
      <div
        className={`stage__frame${picking ? ' stage__frame--picking' : ''}`}
        ref={frameRef}
        style={{width: box.w || undefined, height: box.h || undefined}}
        data-composition-width={composition.width}
        data-composition-height={composition.height}
      >
        {withObserver(
          <Player
            ref={playerRef}
            component={component}
            inputProps={composition.defaultProps ?? {}}
            durationInFrames={composition.durationInFrames}
            compositionWidth={composition.width}
            compositionHeight={composition.height}
            fps={composition.fps}
            // 0 = 不预挂载固定数量的共享 <audio> 池，避免含 >24 条并行音效/口播的合成触发 Remotion 上限崩溃
            numberOfSharedAudioTags={0}
            errorFallback={({error}) => (
              <div className="stage__invalid" data-testid="stage-render-error">
                合成渲染出错：{error.message}
              </div>
            )}
            controls={false}
            clickToPlay={false}
            doubleClickToFullscreen={false}
            playbackRate={playbackRate}
            loop={loop}
            inFrame={range?.inFrame ?? null}
            outFrame={range?.outFrame ?? null}
            initiallyMuted={muted}
            acknowledgeRemotionLicense
            style={{width: '100%', height: '100%'}}
          />,
        )}

        {scanningOverlay}
        {picking && (
          <div
            className="hit-layer"
            data-vibe-chrome="true"
            data-testid="hit-layer"
            onPointerMove={handleMove}
            onPointerLeave={handleLeave}
            onPointerDown={handlePointerDown}
            onClick={handleClick}
          />
        )}

        {picking && overlay(hover, 'pick-hover', 'pick-hover')}
        {overlay(selectedBox ?? null, 'pick-selected', 'pick-selected')}
      </div>
    </div>
  );
};
