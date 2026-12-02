import React from 'react';
import type {CompositionInfo, Note} from '../shared/types.ts';
import type {Timeline as ShotTable} from '../shared/frame-anchor.ts';
import {actLabel, shotLabel} from '../shared/timeline-nav.ts';

type Props = {
  composition: CompositionInfo;
  frame: number;
  table: ShotTable | null;
  notes: Note[];
  onSeek: (f: number) => void;
  onPickNote: (note: Note) => void;
};

/**
 * 时间轴：播放头 + 拖拽 + 镜头分色 + 意见刻度（R2 / R5）。
 *
 * R10-NAV-05 新增「分幕轨 + 分镜轨」两行可点击块，播放头纵向跨三行；
 * 既有 `.timeline__track` 仍是自由跳帧的拖拽面（5 个 E2E 的 `gotoFrame` 依赖它），
 * 既有 `.timeline__shot` 色带保持不可点。无表时两行不渲染，回退单轨。
 */
export const Timeline: React.FC<Props> = ({
  composition,
  frame,
  table,
  notes,
  onSeek,
  onPickNote,
}) => {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = React.useState(false);
  const draggingRef = React.useRef(false);

  const total = composition.durationInFrames;
  const pct = total > 0 ? (frame / total) * 100 : 0;

  const seekFromEvent = React.useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      onSeek(Math.round(ratio * (total - 1)));
    },
    [onSeek, total],
  );

  /**
   * 拖拽监听用 **ref** 判定，而不是 state。
   *
   * 原实现把 window 的 pointermove/pointerup 放在 `useEffect([dragging])` 里，
   * effect 要等 React 提交后才挂上。如果 pointerdown 与 pointerup 在同一 tick 内发生
   * （自动化、触屏轻点、快速点击都可能），up 会被漏掉，时间轴永久停在「拖拽中」，
   * 之后任何鼠标移动都会改写帧号。
   *
   * 改成：pointerdown 时同步置 ref 并**立刻**挂 window 监听，pointerup 时同步摘掉。
   */
  const detachWindowListeners = React.useRef<(() => void) | null>(null);

  const endDrag = React.useCallback(() => {
    draggingRef.current = false;
    setDragging(false);
    detachWindowListeners.current?.();
    detachWindowListeners.current = null;
  }, []);

  const startDrag = React.useCallback(
    (clientX: number) => {
      if (draggingRef.current) return;
      draggingRef.current = true;
      setDragging(true);
      seekFromEvent(clientX);

      const onMove = (e: PointerEvent) => {
        if (!draggingRef.current) return;
        seekFromEvent(e.clientX);
      };
      const onUp = () => endDrag();
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      detachWindowListeners.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
    },
    [seekFromEvent, endDrag],
  );

  // 卸载时兜底清理，避免监听泄漏。
  React.useEffect(() => () => detachWindowListeners.current?.(), []);

  const visibleNotes = React.useMemo(
    () => notes.filter((n) => n.compositionId === composition.id),
    [notes, composition.id],
  );

  void dragging;

  const blockPct = (start: number, duration: number) => ({
    left: `${total > 0 ? (start / total) * 100 : 0}%`,
    width: `${total > 0 ? (duration / total) * 100 : 0}%`,
  });

  return (
    <div className="timeline">
      <div className="timeline__stack">
        {table && (
          <div className="timeline__actrow" data-testid="timeline-act-row">
            {table.acts.map((act) => {
              const style = blockPct(act.start, act.durationInFrames);
              const wide = act.durationInFrames / Math.max(1, total) >= 0.06;
              return (
                <button
                  key={act.actId}
                  type="button"
                  className="timeline__actblock"
                  data-testid="timeline-act"
                  data-act-id={act.actId}
                  style={style}
                  title={`${actLabel(act)} · ${act.start}–${act.start + act.durationInFrames - 1}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onSeek(act.start)}
                >
                  {wide ? actLabel(act) : ''}
                </button>
              );
            })}
          </div>
        )}

        {table && (
          <div className="timeline__shotrow" data-testid="timeline-shot-row">
            {table.shots.map((shot, index) => {
              const style = blockPct(shot.start, shot.durationInFrames);
              const wide = shot.durationInFrames / Math.max(1, total) >= 0.06;
              return (
                <button
                  key={shot.shotId}
                  type="button"
                  className={`timeline__shotblock timeline__shotblock--${index % 4}`}
                  data-testid="timeline-shot-block"
                  data-shot-id={shot.shotId}
                  data-act-id={shot.actId === null ? '' : shot.actId}
                  style={style}
                  title={`${shotLabel(shot)} · ${shot.durationInFrames}f`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onSeek(shot.start)}
                >
                  {wide ? shotLabel(shot) : ''}
                </button>
              );
            })}
          </div>
        )}

        <div
          className="timeline__track"
          ref={trackRef}
          data-testid="timeline-track"
          onPointerDown={(e) => {
            // 刻度自己的 pointerdown 已 stopPropagation，不会走到这里。
            if (e.button !== 0) return;
            e.preventDefault();
            startDrag(e.clientX);
          }}
          role="slider"
          aria-label="播放头"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, total - 1)}
          aria-valuenow={frame}
          tabIndex={0}
          onKeyDown={(e) => {
            // 方向键统一交给 App 的全局快捷键处理（含 Shift ±15），
            // 这里只消费事件，避免同一按键被处理两次而走 2 帧。
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
            }
          }}
        >
          {table && (
            <div className="timeline__shots">
              {table.shots.map((shot, index) => {
                const left = (shot.start / total) * 100;
                const width = (shot.durationInFrames / total) * 100;
                return (
                  <div
                    key={shot.shotId}
                    className={`timeline__shot timeline__shot--${index % 4}`}
                    style={{left: `${left}%`, width: `${width}%`}}
                    title={`${shot.shotId} · ${shot.durationInFrames}f`}
                  />
                );
              })}
            </div>
          )}

          <div className="timeline__fill" style={{width: `${pct}%`}} />

          {visibleNotes.map((note) => {
            const left = total > 0 ? (note.frameAnchor.absoluteFrame / total) * 100 : 0;
            return (
              <button
                key={note.id}
                type="button"
                className={`timeline__mark timeline__mark--${note.status}`}
                style={{left: `${left}%`}}
                title={`${note.status} · ${note.text.slice(0, 30)}`}
                aria-label={`意见刻度 ${note.text.slice(0, 20)}`}
                // 刻度只占自己那几像素，不再整列拦截轨道点击；
                // 未点中刻度时事件落到轨道上，按普通跳帧处理。
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onPickNote(note);
                }}
              />
            );
          })}
        </div>

        <div className="timeline__head" style={{left: `${pct}%`}} />
      </div>

      <div className="timeline__scale">
        <span>0</span>
        <span>{Math.round(total / 2)}</span>
        <span>{total}</span>
      </div>
    </div>
  );
};
