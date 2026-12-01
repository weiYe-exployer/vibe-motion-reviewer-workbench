import React from 'react';
import type {
  CompositionInfo,
  ElementFingerprint,
  JsxAnchor,
  JsxAnchorInput,
  Note,
  NoteCategory,
  NoteInput,
  NoteSeverity,
  NoteStatus,
} from '../shared/types.ts';
import {NOTE_CATEGORIES, NOTE_SEVERITIES, canTransition} from '../shared/validate.ts';
import {
  classifyJsxAnchor,
  formatJsxLocation,
  formatJsxRange,
  type JsxManifest,
} from '../shared/jsx-manifest.ts';
import type {AnchorView} from './useNotes.ts';

export type DraftContext = {
  compositionId: string;
  frame: number;
  frameAnchor: NoteInput['frameAnchor'];
  fingerprint: ElementFingerprint | null;
  /** 精确 JSX 定义引用（可选；没有时降级为容器锚点）。 */
  jsxAnchorInput?: JsxAnchorInput | null;
};

type Props = {
  composition: CompositionInfo;
  notes: Note[];
  selectedId: string | null;
  anchorOf: (note: Note) => AnchorView;
  draft: DraftContext | null;
  /** 构建期 manifest：用于显示精度与复核提示。 */
  jsxManifest?: JsxManifest | null;
  onSelect: (note: Note) => void;
  onCreate: (input: NoteInput) => Promise<void>;
  onUpdate: (input: NoteInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSeek: (frame: number) => void;
};

const CATEGORY_LABEL: Record<NoteCategory, string> = {
  layout: '版式',
  copy: '文案',
  color: '颜色',
  motion: '动效',
  timing: '节奏',
  other: '其它',
};

const SEVERITY_LABEL: Record<NoteSeverity, string> = {
  blocker: '阻断',
  normal: '一般',
  nit: '细节',
};

const STATUS_LABEL: Record<NoteStatus, string> = {
  open: '待处理',
  fixed: '已修',
  verified: '已验证',
  rejected: '已驳回',
};

export const NotesPanel: React.FC<Props> = ({
  composition,
  notes,
  selectedId,
  anchorOf,
  draft,
  jsxManifest = null,
  onSelect,
  onCreate,
  onUpdate,
  onDelete,
  onSeek,
}) => {
  const [text, setText] = React.useState('');
  const [category, setCategory] = React.useState<NoteCategory>('layout');
  const [severity, setSeverity] = React.useState<NoteSeverity>('normal');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const textRef = React.useRef<HTMLTextAreaElement>(null);

  const selected = notes.find((n) => n.id === selectedId) ?? null;
  const compositionNotes = notes.filter((n) => n.compositionId === composition.id);

  // 快捷键：N 聚焦输入框。
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'n' || e.key === 'N') {
        const target = e.target as HTMLElement | null;
        if (target && /input|textarea|select/i.test(target.tagName)) return;
        e.preventDefault();
        textRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submit = async () => {
    if (!draft) {
      setError('请先选择一帧（点选模式或整帧意见）');
      return;
    }
    if (text.trim().length === 0) {
      setError('意见内容不能为空');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        compositionId: draft.compositionId,
        frameAnchor: draft.frameAnchor,
        fingerprint: draft.fingerprint,
        category,
        text,
        severity,
        ...(draft.jsxAnchorInput ? {jsxAnchorInput: draft.jsxAnchorInput} : {}),
      });
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (note: Note, status: NoteStatus) => {
    if (!canTransition(note.status, status)) return;
    setBusy(true);
    setError(null);
    try {
      await onUpdate({
        id: note.id,
        compositionId: note.compositionId,
        frameAnchor: note.frameAnchor,
        fingerprint: note.fingerprint,
        category: note.category,
        text: note.text,
        severity: note.severity,
        status,
        agentReply: note.agentReply,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="panel" data-testid="notes-panel">
      <section className="panel__section">
        <h2 className="panel__title">新建意见</h2>
        <div className="draft">
          <div className="draft__meta">
            <span className="mono">帧 {draft ? draft.frame : '—'}</span>
            {draft?.fingerprint ? (
              <span className="draft__element">
                {draft.fingerprint.tagName}
                {draft.fingerprint.text ? ` · ${draft.fingerprint.text}` : ''}
              </span>
            ) : (
              <span className="draft__element dim">整帧</span>
            )}
          </div>
          {draft?.fingerprint && (
            <JsxAnchorLine anchor={draft.fingerprint.jsxAnchor ?? null} manifest={jsxManifest} />
          )}

          <textarea
            ref={textRef}
            className="draft__text"
            data-testid="note-text"
            placeholder="描述问题…（⌘↵ 保存，N 聚焦）"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
          />

          <div className="draft__row">
            <label>
              分类
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as NoteCategory)}
              >
                {NOTE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              严重度
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as NoteSeverity)}
              >
                {NOTE_SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {SEVERITY_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn--primary"
              data-testid="note-save"
              disabled={busy}
              onClick={() => void submit()}
            >
              保存
            </button>
          </div>
          {error && <p className="panel__error">{error}</p>}
        </div>
      </section>

      <section className="panel__section panel__section--grow">
        <h2 className="panel__title">
          意见 <span className="dim">{compositionNotes.length}</span>
        </h2>
        {compositionNotes.length === 0 && <p className="dim">暂无意见</p>}
        <ul className="notes" data-testid="notes-list">
          {compositionNotes.map((note) => {
            const anchor = anchorOf(note);
            const needsReview = anchor.needsReview;
            return (
              <li
                key={note.id}
                className={`note${note.id === selectedId ? ' note--active' : ''}`}
                data-testid="note-item"
                onClick={() => {
                  onSelect(note);
                  onSeek(note.frameAnchor.absoluteFrame);
                }}
              >
                <div className="note__head">
                  <span className={`note__status note__status--${note.status}`}>
                    {STATUS_LABEL[note.status]}
                  </span>
                  <span className="note__frame mono">帧 {note.frameAnchor.absoluteFrame}</span>
                  <span className="note__shot">{note.frameAnchor.shotId}</span>
                </div>
                <p className="note__text">{note.text}</p>
                {note.fingerprint && (
                  <p className="note__element dim">
                    {note.fingerprint.tagName}
                    {note.fingerprint.sourceLocation
                      ? ` · ${note.fingerprint.sourceLocation.file}:${note.fingerprint.sourceLocation.line}`
                      : ''}
                  </p>
                )}
                {note.fingerprint && (
                  <JsxAnchorLine
                    anchor={note.fingerprint.jsxAnchor ?? null}
                    manifest={jsxManifest}
                    testId="note-jsx"
                  />
                )}
                {needsReview && (
                  <p className="note__review" data-testid="note-review">
                    ⚠ 需人工复核：{reviewReason(anchor)}
                  </p>
                )}
                {note.agentReply && (
                  <p className="note__reply">Agent：{note.agentReply}</p>
                )}
                <div className="note__actions">
                  {(['fixed', 'verified', 'rejected'] as NoteStatus[]).map((status) =>
                    status !== note.status && canTransition(note.status, status) ? (
                      <button
                        key={status}
                        type="button"
                        className="btn btn--ghost"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void changeStatus(note, status);
                        }}
                      >
                        {STATUS_LABEL[status]}
                      </button>
                    ) : null,
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost btn--danger"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onDelete(note.id);
                    }}
                  >
                    删除
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </aside>
  );
};

function reviewReason(anchor: AnchorView): string {
  switch (anchor.outcome) {
    case 'shot-missing':
      return '原镜头已不存在';
    case 'frame-outside-shot':
      return '该帧已不在原镜头内';
    case 'table-absent-for-real-anchor':
      return '该合成时间轴缺失，无法核实';
    case 'table-invalid':
      return '时间轴无效，无法核实';
    default:
      return '需复核';
  }
}

/**
 * 精确 JSX 位置行：可复制的 `file:line:col` + 范围 + 实例线索 + 精度徽标。
 *
 * - `precise-jsx`：源码未变，精确。
 * - `precise-jsx-stale` / `unresolved`：**显式提示需复核**，但**不改写**已存值。
 * - 无锚点（旧 note）：不渲染（保持旧 UI 行为）。
 */
const JsxAnchorLine: React.FC<{
  anchor: JsxAnchor | null;
  manifest: JsxManifest | null;
  testId?: string;
}> = ({anchor, manifest, testId}) => {
  if (!anchor || anchor.precision !== 'element') return null;
  const verdict = classifyJsxAnchor({anchor, manifest});
  const location = formatJsxLocation(anchor);
  const badge =
    verdict.precision === 'precise-jsx'
      ? '精确 JSX'
      : verdict.precision === 'precise-jsx-stale'
        ? '源码已变'
        : verdict.precision === 'unresolved'
          ? '无法定位'
          : '容器锚点';

  return (
    <div className="jsx-anchor" data-testid={testId ?? 'jsx-anchor'}>
      <span className={`jsx-anchor__badge jsx-anchor__badge--${verdict.precision}`}>{badge}</span>
      {/* 可复制：用户可直接选中这段文本交给 Agent。 */}
      <code className="jsx-anchor__loc" data-testid="jsx-anchor-loc" title="点击复制">
        {location}
      </code>
      <span className="jsx-anchor__range dim">
        {formatJsxRange(anchor)} · {anchor.tagName}
      </span>
      {anchor.instance && (
        <span className="jsx-anchor__instance dim" data-testid="jsx-anchor-instance">
          实例 {anchor.instance.kind}={anchor.instance.value}
          {anchor.instanceRisk === 'reorder' ? '（重排后可能失效）' : ''}
        </span>
      )}
      {verdict.needsReview && (
        <span className="jsx-anchor__review" data-testid="jsx-anchor-review">
          ⚠ 需复核：{verdict.reason ?? '源码可能已变更'}
        </span>
      )}
    </div>
  );
};
