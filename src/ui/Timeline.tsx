import React from 'react';
import type {CompositionInfo, Note} from '../shared/types.ts';
import type {SequenceNode} from '../shared/sequence-tree.ts';

type Props = {
  composition: CompositionInfo;
  frame: number;
  /** 当前合成的可见序列（隐藏与媒体已排除）。 */
  sequences: SequenceNode[];
  /** 按 depth 分轨的行（depth ≥ 2 已收敛到第 3 行）。 */
  rows: Array<{depth: number; nodes: SequenceNode[]}>;
  /** 当前帧的命中路径键集合（同帧多个命中时全部高亮）。 */
  currentKeys: ReadonlySet<string>;
  notes: Note[];
  onSeek: (f: number) => void;
  onPickNote: (note: Note) => void;
};

/**
 * 底部时间轴：序列多轨 + 自由拖拽轨 + 意见刻度（R11-SEQ-03）。
 *
 * 结构（自上而下）：`timeline-sequence-row` × 最多 3 行 → `timeline-track`（自由拖拽）
 * → 跨全部行的 `timeline__head`。零序列时不渲染任何序列行，回退单轨。
 *
 * 保留 v0.3.0 的既有语义：`timeline-track` 的点击/拖拽自由跳帧、方向键交给 App
 * 全局快捷键、`.timeline__mark` 的 `stopPropagation` + 选中意见、播放头跨轨。
 */
export const Timeline: React.FC<Props> = ({
  composition,
  frame,
  sequences,
  rows,
  currentKeys,
  notes,
  onSeek,
  onPickNote,
}) => {
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = React.useState(false);
  const draggingRef = React.useRef(false);
  const suppressNextClickRef = React.useRef(false);

  const DRAG_THRESHOLD_PX = 4;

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
   * pointerdown 时同步置 ref 并**立刻**挂 window 监听，pointerup 时同步摘掉，
   * 避免「按下与松开在同一 tick」时漏掉 up、时间轴永久停在拖拽中。
   *
   * `deferThreshold = true` 用于序列块：按下不动不立即跳帧（保留单点跳块起点语义），
   * 水平拖动超过阈值后才切入自由拖拽并抑制随后的合成 click。
   */
  const detachWindowListeners = React.useRef<(() => void) | null>(null);

  const endDrag = React.useCallback(() => {
    draggingRef.current = false;
    setDragging(false);
    detachWindowListeners.current?.();
    detachWindowListeners.current = null;
  }, []);

  const startDrag = React.useCallback(
    (startX: number, options?: {deferThreshold?: boolean}) => {
      if (draggingRef.current) return;
      const deferThreshold = options?.deferThreshold ?? false;
      suppressNextClickRef.current = false;
      draggingRef.current = true;
      let engaged = !deferThreshold;
      if (engaged) {
        setDragging(true);
        seekFromEvent(startX);
      }

      const onMove = (e: PointerEvent) => {
        if (!draggingRef.current) return;
        if (!engaged) {
          if (Math.abs(e.clientX - startX) < DRAG_THRESHOLD_PX) return;
          engaged = true;
          setDragging(true);
        }
        seekFromEvent(e.clientX);
      };
      const onUp = () => {
        if (deferThreshold && engaged) {
          suppressNextClickRef.current = true;
          setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 0);
        }
        endDrag();
      };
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

  // 行高按设计 §4.4 收紧，使「3 行序列轨 + 自由轨」整栈不超过 46px：
  // 10 + 2 + 10 + 2 + 8 + 2 + 12 = 46。
  const rowHeight = (depth: number) => (depth >= 2 ? 8 : 10);

  return (
    <div className="timeline">
      <div
        className="timeline__stack"
        onPointerDown={(e) => {
          // 序列行空白处与自由轨都支持立即按下拖拽；序列块与刻度会自行 stopPropagation。
          if (e.button !== 0) return;
          e.preventDefault();
          startDrag(e.clientX);
        }}
      >
        {rows.map((row) => (
          <div
            key={row.depth}
            className="timeline__seqrow"
            data-testid="timeline-sequence-row"
            data-depth={row.depth}
            style={{height: rowHeight(row.depth)}}
          >
            {row.nodes.map((node) => {
              const style = blockPct(node.absFrom, node.absDuration);
              const isCurrent = currentKeys.has(node.key);
              const wide = node.absDuration / Math.max(1, total) >= 0.06;
              // 完全重叠的兄弟段（例如同一 from/duration 的 Hero 与 Pic）若完全覆盖，
              // 上层会吃掉下层点击。按「同几何兄弟」序号在行内纵向均分，保持
              // left/width 比例不变（N-E23），又让每块都可点击（N-E22）。
              const coincident = row.nodes.filter(
                (other) =>
                  other.absFrom === node.absFrom &&
                  other.absDuration === node.absDuration,
              );
              const slot = coincident.findIndex((other) => other.key === node.key);
              const slots = Math.max(1, coincident.length);
              const height = rowHeight(row.depth);
              const slotStyle =
                slots > 1
                  ? {top: (slot * height) / slots, height: height / slots}
                  : {height};
              return (
                <button
                  key={node.key}
                  type="button"
                  className={`timeline__seqblock timeline__seqblock--${node.depth % 4}${
                    isCurrent ? ' timeline__seqblock--current' : ''
                  }`}
                  data-testid="timeline-sequence"
                  data-sequence-key={node.key}
                  data-depth={node.depth}
                  data-current={isCurrent ? 'true' : 'false'}
                  style={{...style, ...slotStyle}}
                  title={`${node.name} · ${node.absFrom}–${node.absFrom + node.absDuration - 1}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (e.button !== 0) return;
                    startDrag(e.clientX, {deferThreshold: true});
                  }}
                  onClick={() => {
                    if (suppressNextClickRef.current) {
                      suppressNextClickRef.current = false;
                      return;
                    }
                    onSeek(node.absFrom);
                  }}
                >
                  {wide ? node.name : ''}
                </button>
              );
            })}
          </div>
        ))}

        <div
          className="timeline__track"
          ref={trackRef}
          data-testid="timeline-track"
          onPointerDown={(e) => {
            // 序列块与刻度自己的 pointerdown 已 stopPropagation，不会走到这里。
            e.stopPropagation();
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

/** 供 App 判断是否需要渲染序列行（零序列时回退单轨）。 */
export function hasSequenceRows(sequences: readonly SequenceNode[]): boolean {
  return sequences.length > 0;
}
