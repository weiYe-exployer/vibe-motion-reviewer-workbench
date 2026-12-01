import React from 'react';
import {Player, type PlayerRef} from '@remotion/player';
import type {Box, CompositionInfo, ElementFingerprint} from '../shared/types.ts';
import {compositionToViewport, type Rect} from '../shared/geometry.ts';
import {pickAt, compositionBoxOf, type PickContext, type PickResult} from './fingerprint.ts';
import {sourceLocationOf} from './source-location.ts';

export type StageHandle = {
  /** 舞台内容框的视口矩形；未挂载时返回 null。 */
  getStageRect: () => Rect | null;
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
}) => {
  const playerRef = React.useRef<PlayerRef>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({w: 0, h: 0});
  const [hover, setHover] = React.useState<Box | null>(null);

  // 保持宽高比，用浮点尺寸（不做 floor，避免比例误差）。
  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const scale = Math.min(rect.width / composition.width, rect.height / composition.height);
      setBox({w: composition.width * scale, h: composition.height * scale});
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [composition.width, composition.height]);

  const stageRect = React.useCallback((): Rect | null => {
    const el = frameRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {left: rect.left, top: rect.top, width: rect.width, height: rect.height};
  }, []);

  React.useEffect(() => {
    if (!onStageReady) return;
    onStageReady({getStageRect: stageRect});
  }, [onStageReady, stageRect]);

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

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!picking) return;
      e.preventDefault();
      e.stopPropagation();
      const ctx = buildContext();
      if (!ctx) return;
      onPick(pickAt(e.clientX, e.clientY, ctx));
    },
    [picking, buildContext, onPick],
  );

  const overlay = (target: Box | null, className: string) => {
    const rect = stageRect();
    if (!target || !rect || box.w <= 0 || box.h <= 0) return null;
    const origin = compositionToViewport(target.x, target.y, rect, {
      width: composition.width,
      height: composition.height,
    });
    const scaleX = rect.width / composition.width;
    const scaleY = rect.height / composition.height;
    return (
      <div
        className={className}
        data-vibe-chrome="true"
        style={{
          left: origin.x - rect.left,
          top: origin.y - rect.top,
          width: target.width * scaleX,
          height: target.height * scaleY,
        }}
      />
    );
  };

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
        <Player
          ref={playerRef}
          component={component}
          inputProps={composition.defaultProps ?? {}}
          durationInFrames={composition.durationInFrames}
          compositionWidth={composition.width}
          compositionHeight={composition.height}
          fps={composition.fps}
          numberOfSharedAudioTags={24}
          controls={false}
          clickToPlay={false}
          doubleClickToFullscreen={false}
          acknowledgeRemotionLicense
          style={{width: '100%', height: '100%'}}
        />

        {picking && (
          <div
            className="hit-layer"
            data-vibe-chrome="true"
            data-testid="hit-layer"
            onPointerMove={handleMove}
            onPointerLeave={handleLeave}
            onClick={handleClick}
          />
        )}

        {picking && overlay(hover, 'pick-hover')}
        {overlay(selectedBox ?? null, 'pick-selected')}
      </div>
    </div>
  );
};
