import React from 'react';
import type {
  AnchorResolution,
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
  canDeleteNote,
  canWithdrawNote,
  isHandedOff,
  isHistory,
  isReviewQueue,
  isTodo,
  recurrenceCandidates,
  supersedeCandidates,
} from '../shared/ledger.ts';

/**
 * 「替代为…」候选：同合成、同锚点（同一序列/同一帧位）的其它待办意见。
 *
 * 只按合成过滤会把**别的序列**的意见也列进来，它们的正文会出现在当前条目
 * 的 DOM 里（下拉选项），既干扰阅读，也让「按正文定位条目」失去唯一性。
 * 同一锚点才是「用哪条新意见替代这条旧意见」的合理范围。
 */
function replaceableCandidates(note: Note, all: readonly Note[]): Note[] {
  const shotId = note.frameAnchor.shotId;
  return supersedeCandidates(note, all).filter(
    (other) => other.frameAnchor.shotId === shotId,
  );
}
import {
  formatJsxLocation,
  formatJsxRange,
  type JsxManifest,
} from '../shared/jsx-manifest.ts';
import {revisionOf} from './client.ts';
import type {AnchorView, FrameResolution} from './useNotes.ts';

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
  frameResolutionOf: (note: Note) => FrameResolution;
  resolutionOf: (note: Note) => AnchorResolution | null;
  draft: DraftContext | null;
  /** 构建期 manifest：用于显示精度与复核提示。 */
  jsxManifest?: JsxManifest | null;
  /** 当前帧最内层序列的结构键；null 表示不在任何序列内（过滤禁用且不生效）。 */
  currentSequenceKey?: string | null;
  /** 该合成是否有可见序列（用于禁用提示文案）。 */
  hasSequences?: boolean;
  onSelect: (note: Note) => void;
  onCreate: (input: NoteInput) => Promise<void>;
  onUpdate: (input: NoteInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onHandoff: (id: string, revision: number) => Promise<void>;
  onWithdraw: (id: string, revision: number) => Promise<void>;
  onSupersede: (id: string, by: string, revision: number) => Promise<void>;
  onReopen: (id: string, revision: number) => Promise<void>;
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
  withdrawn: '已撤回',
  superseded: '已替代',
};

type ViewTab = 'todo' | 'review' | 'history' | 'all';

const VIEW_TABS: Array<{key: ViewTab; label: string}> = [
  {key: 'todo', label: '待修复'},
  {key: 'review', label: '待复核'},
  {key: 'history', label: '历史'},
  {key: 'all', label: '全部'},
];

export const NotesPanel: React.FC<Props> = ({
  composition,
  notes,
  selectedId,
  anchorOf,
  frameResolutionOf,
  resolutionOf,
  draft,
  jsxManifest = null,
  currentSequenceKey = null,
  hasSequences = true,
  onSelect,
  onCreate,
  onUpdate,
  onDelete,
  onHandoff,
  onWithdraw,
  onSupersede,
  onReopen,
  onSeek,
}) => {
  const [text, setText] = React.useState('');
  const [category, setCategory] = React.useState<NoteCategory>('layout');
  const [severity, setSeverity] = React.useState<NoteSeverity>('normal');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<ViewTab>('all');
  const [onlyNeedsReview, setOnlyNeedsReview] = React.useState(false);
  const [onlyCurrentSequence, setOnlyCurrentSequence] = React.useState(false);
  const [recurrenceOf, setRecurrenceOf] = React.useState<string>('');
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const textRef = React.useRef<HTMLTextAreaElement>(null);

  const selected = notes.find((n) => n.id === selectedId) ?? null;
  const compositionNotes = notes.filter((n) => n.compositionId === composition.id);
  // 切换合成重置序列过滤（与 Tab 重置口径一致，避免跨合成误过滤）。
  React.useEffect(() => {
    setOnlyCurrentSequence(false);
  }, [composition.id]);

  // 无当前序列时勾选状态保留但不生效（等价 false）。
  const sequenceFilterActive = onlyCurrentSequence && currentSequenceKey !== null;

  const visibleNotes = compositionNotes.filter((note) => {
    if (tab === 'todo' && !isTodo(note)) return false;
    if (tab === 'review' && !isReviewQueue(note)) return false;
    if (tab === 'history' && !isHistory(note)) return false;
    if (onlyNeedsReview && !anchorOf(note).needsReview) return false;
    if (sequenceFilterActive) {
      // 只保留原生锚点且结构键等于当前最内层序列的意见（设计 §5.4）。
      if (note.frameAnchor.shotId !== `seq:${currentSequenceKey}`) return false;
    }
    return true;
  });
  const recurrenceOptions = recurrenceCandidates(compositionNotes);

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
        ...(recurrenceOf ? {recurrenceOf} : {}),
        ...(draft.jsxAnchorInput ? {jsxAnchorInput: draft.jsxAnchorInput} : {}),
      });
      setText('');
      setRecurrenceOf('');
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
        expectedRevision: revisionOf(note),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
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
            <DraftJsxLine anchor={draft.fingerprint.jsxAnchor ?? null} />
          )}
          {!draft?.fingerprint && selected && (
            <p className="draft__hint dim" data-testid="draft-hint">
              已选中历史意见（只读）；点选画面或按 Esc 可新建
            </p>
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
          {recurrenceOptions.length > 0 && (
            <div className="draft__row">
              <label>
                复发关联（可选）
                <select
                  data-testid="note-recurrence"
                  value={recurrenceOf}
                  onChange={(e) => setRecurrenceOf(e.target.value)}
                >
                  <option value="">不关联</option>
                  {recurrenceOptions.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.text.slice(0, 24)} · 帧 {n.frameAnchor.absoluteFrame}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {error && <p className="panel__error">{error}</p>}
        </div>
      </section>

      <section className="panel__section panel__section--grow">
        <h2 className="panel__title">
          意见 <span className="dim">{visibleNotes.length}</span>
        </h2>
        <div className="note-tabs" data-testid="note-tabs">
          {VIEW_TABS.map(({key, label}) => (
            <button
              key={key}
              type="button"
              className={`btn btn--ghost${tab === key ? ' btn--active' : ''}`}
              data-testid={`note-tab-${key}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
          <label className="note-tabs__review">
            <input
              type="checkbox"
              data-testid="note-only-shot"
              checked={onlyCurrentSequence}
              disabled={currentSequenceKey === null}
              title={
                currentSequenceKey === null
                  ? hasSequences
                    ? '当前帧不在任何序列内'
                    : '该合成没有序列'
                  : '仅显示当前序列内的意见'
              }
              onChange={(e) => setOnlyCurrentSequence(e.target.checked)}
            />
            仅看当前序列
          </label>
          <label className="note-tabs__review">
            <input
              type="checkbox"
              data-testid="note-only-review"
              checked={onlyNeedsReview}
              onChange={(e) => setOnlyNeedsReview(e.target.checked)}
            />
            只看需复核
          </label>
        </div>
        {visibleNotes.length === 0 && (
          <p className="dim" data-testid="notes-empty">
            {sequenceFilterActive ? '当前序列暂无意见' : '暂无意见'}
          </p>
        )}
        <ul className="notes" data-testid="notes-list">
          {visibleNotes.map((note) => {
            const anchor = anchorOf(note);
            const needsReview = anchor.needsReview;
            return (
              <li
                key={note.id}
                className={`note${note.id === selectedId ? ' note--active' : ''}`}
                data-testid="note-item"
                data-status={note.status}
                onClick={() => {
                  // 选中既有意见只选中该记录（决策 4）：不改新建草稿。
                  // 帧跳转只在当前待办闭环（open / fixed）且帧锚有效时进行；
                  // 历史终态与失效帧锚一律不自动跳，避免把另一幕误显示成原目标。
                  onSelect(note);
                  if ((note.status === 'open' || note.status === 'fixed') && frameResolutionOf(note).autoJump) {
                    onSeek(note.frameAnchor.absoluteFrame);
                  }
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
                {editingId === note.id ? (
                  <NoteEditor
                    note={note}
                    busy={busy}
                    onCancel={() => setEditingId(null)}
                    onSave={async (next) => {
                      await run(() => onUpdate({...next, id: note.id}));
                      setEditingId(null);
                    }}
                  />
                ) : null}
                {canEditNote(note) && editingId !== note.id && (
                  <button
                    type="button"
                    className="btn btn--ghost note__edit-toggle"
                    data-testid="note-edit"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(note.id);
                    }}
                  >
                    编辑
                  </button>
                )}
                {note.fingerprint && (
                  <p className="note__element dim">
                    {note.fingerprint.tagName}
                    {note.fingerprint.text ? ` · ${note.fingerprint.text}` : ''}
                  </p>
                )}
                {note.fingerprint?.sourceLocation && (
                  // 容器源码位置（Sequence 栈推导）只作为创建时的原始记录，
                  // 收进标成历史的折叠详情，不渲染成当前行动线索、不可点击复制。
                  <details className="jsx-anchor__history" data-testid="note-source-record">
                    <summary className="dim">原始记录（创建时）</summary>
                    <p className="note__element dim" data-testid="note-source-location">
                      {`${note.fingerprint.sourceLocation.file}:${note.fingerprint.sourceLocation.line}`}
                    </p>
                  </details>
                )}
                <NoteLocation
                  note={note}
                  resolution={resolutionOf(note)}
                  frame={frameResolutionOf(note)}
                />
                <LedgerLine note={note} notes={notes} />
                {needsReview && (
                  <p className="note__review" data-testid="note-review">
                    ⚠ 需人工复核：{reviewReason(anchor)}
                  </p>
                )}
                {note.agentReceipt && (
                  <p className="note__reply" data-testid="note-receipt">
                    Agent 完成回执：{note.agentReceipt.summary}
                    {note.agentReceipt.verification ? `（校验：${note.agentReceipt.verification}）` : ''}
                  </p>
                )}
                {!note.agentReceipt && note.agentReply && (
                  <p className="note__reply">Agent：{note.agentReply}</p>
                )}
                <div
                  className="note__actions"
                >
                  {note.status === 'fixed' && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      data-testid="note-reopen"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void run(() => onReopen(note.id, revisionOf(note)));
                      }}
                    >
                      重新打开
                    </button>
                  )}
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
                  {isTodo(note) && !isHandedOff(note) && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      data-testid="note-handoff"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void run(() => onHandoff(note.id, revisionOf(note)));
                      }}
                    >
                      交接
                    </button>
                  )}
                  {canWithdrawNote(note).ok && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      data-testid="note-withdraw"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!window.confirm('撤回后该意见退出待办并保留记录，确定撤回？')) return;
                        void run(() => onWithdraw(note.id, revisionOf(note)));
                      }}
                    >
                      撤回
                    </button>
                  )}
                  {isTodo(note) && replaceableCandidates(note, notes).length > 0 && (
                    <SupersedePicker
                      note={note}
                      notes={notes}
                      disabled={busy}
                      onPick={(by) => {
                        if (
                          !window.confirm('确认用选中的意见替代当前意见？旧意见将标记为已替代。')
                        ) {
                          return;
                        }
                        void run(() => onSupersede(note.id, by, revisionOf(note)));
                      }}
                    />
                  )}
                  {canDeleteNote(note, notes).ok && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--danger"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void run(() => onDelete(note.id));
                      }}
                    >
                      删除
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </aside>
  );
};

/** 台账信息行：修订、交接、替代、撤回、复发、冻结（仅从 JSON 派生）。 */
const LedgerLine: React.FC<{note: Note; notes: Note[]}> = ({note}) => {
  const parts: string[] = [];
  if (typeof note.revision === 'number' && note.revision > 0) parts.push(`第 ${note.revision} 版`);
  if (note.handoff) parts.push(`已交接（${note.handoff.channel}）`);
  if (note.supersededBy) parts.push(`已被 ${shortId(note.supersededBy)} 接替`);
  if (note.supersedes) parts.push(`接替 ${shortId(note.supersedes)}`);
  if (note.withdrawnAt) parts.push(`撤回于 ${note.withdrawnAt}`);
  if (note.recurrenceOf) parts.push(`复发关联 ${shortId(note.recurrenceOf)}`);
  if (note.frozen) parts.push('已冻结');
  if (parts.length === 0) return null;
  return (
    <p className="note__ledger dim" data-testid="note-ledger">
      {parts.join(' · ')}
    </p>
  );
};

function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** 工作台内可编辑的意见：待修复或待复核（终态不可编辑）。 */
function canEditNote(note: Note): boolean {
  return note.status === 'open' || note.status === 'fixed';
}

/** 行内编辑器：沿用原 ID 改措辞/分类/严重度（R6-LEDGER-01）。 */
const NoteEditor: React.FC<{
  note: Note;
  busy: boolean;
  onCancel: () => void;
  onSave: (next: Omit<NoteInput, 'id'> & {expectedRevision: number}) => Promise<void>;
}> = ({note, busy, onCancel, onSave}) => {
  const [text, setText] = React.useState(note.text);
  const [category, setCategory] = React.useState(note.category);
  const [severity, setSeverity] = React.useState(note.severity);
  return (
    <div className="note__editor" data-testid="note-editor" onClick={(e) => e.stopPropagation()}>
      <textarea
        className="draft__text"
        data-testid="note-edit-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="draft__row">
        <label>
          分类
          <select
            data-testid="note-edit-category"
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
            data-testid="note-edit-severity"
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
          data-testid="note-edit-save"
          disabled={busy}
          onClick={() =>
            void onSave({
              compositionId: note.compositionId,
              frameAnchor: note.frameAnchor,
              fingerprint: note.fingerprint,
              category,
              text,
              severity,
              agentReply: note.agentReply,
              expectedRevision: revisionOf(note),
            })
          }
        >
          保存修改
        </button>
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
};

const SupersedePicker: React.FC<{
  note: Note;
  notes: Note[];
  disabled: boolean;
  onPick: (by: string) => void;
}> = ({note, notes, disabled, onPick}) => {
  const candidates = replaceableCandidates(note, notes);
  const [by, setBy] = React.useState('');
  return (
    <span className="note__supersede">
      <select
        data-testid="note-supersede-target"
        value={by}
        disabled={disabled}
        onChange={(e) => setBy(e.target.value)}
        onClick={(e) => e.stopPropagation()}
      >
        <option value="">替代为…</option>
        {candidates.map((n) => (
          <option key={n.id} value={n.id}>
            {n.text.slice(0, 20)} · 帧 {n.frameAnchor.absoluteFrame}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn btn--ghost"
        data-testid="note-supersede"
        disabled={disabled || by.length === 0}
        onClick={(e) => {
          e.stopPropagation();
          if (by) onPick(by);
        }}
      >
        替代
      </button>
    </span>
  );
};

function reviewReason(anchor: AnchorView): string {
  switch (anchor.outcome) {
    case 'sequence-missing':
      return '原序列已不在当前工程中';
    case 'frame-outside-sequence':
      return '该帧已不在原序列内';
    default:
      return '需复核';
  }
}

/**
 * 新建草稿的 JSX 行：只显示**当前点选**产生的定义（不含任何历史锚点）。
 */
const DraftJsxLine: React.FC<{anchor: JsxAnchor | null}> = ({anchor}) => {
  if (!anchor || anchor.precision !== 'element') return null;
  return (
    <div className="jsx-anchor" data-testid="jsx-anchor">
      <span className="jsx-anchor__badge jsx-anchor__badge--ok">精确 JSX</span>
      <code className="jsx-anchor__loc" data-testid="jsx-anchor-loc" title="点击复制">
        {formatJsxLocation(anchor)}
      </code>
      <span className="jsx-anchor__range dim">
        {formatJsxRange(anchor)} · {anchor.tagName}
      </span>
    </div>
  );
};

/**
 * 当前定义的「复制位置」动作：真实写入剪贴板并给出可见反馈。
 *
 * 只在当前构建**唯一确认**（`jump === 'allowed'`）且意见未修正时出现；
 * 已修改、歧义、失效、缺 manifest 一律不提供。不调用编辑器、不依赖安装。
 */
const CopyCurrentLocation: React.FC<{location: string}> = ({location}) => {
  const [state, setState] = React.useState<'idle' | 'done' | 'failed'>('idle');
  return (
    <span className="jsx-anchor__copy">
      <button
        type="button"
        className="btn btn--ghost jsx-anchor__jump"
        // 该入口占用「查看当前定义」的能力位：动作是复制当前源码位置（可验证），
        // 不打开编辑器、不依赖安装。仅在唯一确认且未修正时渲染。
        data-testid="jsx-anchor-jump"
        onClick={(e) => {
          e.stopPropagation();
          void copyText(location).then(
            () => setState('done'),
            () => setState('failed'),
          );
        }}
        title="复制当前源码位置（项目相对路径:行:列）"
      >
        复制当前源码位置
      </button>
      <span className="dim" data-testid="jsx-anchor-copy-status" role="status">
        {state === 'done' ? '已复制' : state === 'failed' ? '复制失败，请手动选择' : ''}
      </span>
    </span>
  );
};

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // 非安全上下文回退：临时 textarea + execCommand。
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(area);
  if (!ok) throw new Error('copy failed');
}

/**
 * 定位分区：原定义（只读）/ 实例（创建时）/ 当前定义 / 原帧。
 *
 * 五类信息分开渲染、互不覆盖（实现设计 §5.6）：
 * - **原定义**：始终展示，可复制的 `file:line:col`（历史详情保留原位置）；
 * - **当前定义**：仅在 `exact` / `moved` / `formatted` / `edited` 且意见为未修正时出现；
 * - **跳转**：三态——可跳（有当前定义）、禁用（歧义 / 失效 / 已修改）、帧锚失效不自动跳；
 * - 已修改与历史终态默认停用源码定位（决策 2），只读展示原锚点。
 */
const NoteLocation: React.FC<{
  note: Note;
  resolution: AnchorResolution | null;
  frame: FrameResolution;
}> = ({note, resolution, frame}) => {
  const anchor = note.fingerprint?.jsxAnchor ?? null;
  const hasAnchor = !!anchor && anchor.precision === 'element';
  const inactive = note.status !== 'open';

  const originalLocation = hasAnchor ? formatJsxLocation(anchor as JsxAnchor) : null;
  const originalRange = hasAnchor ? formatJsxRange(anchor as JsxAnchor) : null;

  const status = resolution?.definition.status ?? null;
  const current = resolution?.currentLocation ?? null;
  // 实例无法确认时，定义可作信息展示，但不得点亮「当前定义」、不得提供复制/跳转，
  // 且不得点亮任何其它实例（验收后裁决 A）。
  const instanceUnconfirmed = resolution?.instance.ambiguous === true;
  // 旧锚（缺稳定作用域证据）的精准命中只作信息展示（裁决 I），不得当作当前定义。
  const infoOnly = resolution?.definition.infoOnly === true;
  const jumpAllowed =
    !!resolution &&
    resolution.jump === 'allowed' &&
    !!current &&
    !inactive &&
    !instanceUnconfirmed &&
    !infoOnly;
  const showCurrent = !instanceUnconfirmed && !infoOnly && !inactive && !!current;

  const changeLabel =
    status === 'edited' && resolution?.definition.change === 'format-only'
      ? '仅格式变化，内容未变'
      : status === 'edited'
        ? '定义内容已变化'
        : null;

  const statusLabel = (() => {
    if (!resolution) return null;
    if (infoOnly) return {text: '旧锚：定义可定位', tone: 'muted'};
    switch (status) {
      case 'exact':
        return {text: '精确 JSX', tone: 'ok'};
      case 'moved':
        return {text: '已移动', tone: 'info'};
      case 'formatted':
        return {text: '仅格式变化', tone: 'info'};
      case 'edited':
        return {text: '定义已变化', tone: 'warn'};
      case 'ambiguous':
        return {text: '需重新点选', tone: 'warn'};
      case 'unresolved':
        return {text: '源码已变', tone: 'warn'};
      case 'structure-unavailable':
        return {text: '无法跨行号追踪', tone: 'warn'};
      case 'build-unavailable':
        return {text: '定位暂不可用', tone: 'muted'};
      default:
        return null;
    }
  })();

  if (!hasAnchor && !note.fingerprint) return null;

  // 原定义 / 实例的呈现：
  // - 未修正且当前唯一确认：作为只读「原定义」平铺（无复制暗示、不可点击）；
  // - 已修改、历史终态、未修正但定位失效/歧义/构建不可用：收进标成「历史」的折叠详情。
  const originalAsHistory =
    inactive || status === 'unresolved' || status === 'ambiguous' ||
    status === 'structure-unavailable' || status === 'build-unavailable';

  const originalBlock = hasAnchor ? (
    <div className="jsx-anchor__original" data-testid="note-jsx-original">
      <span className="jsx-anchor__label dim">原定义</span>
      <code className="jsx-anchor__loc">{originalLocation}</code>
      <span className="jsx-anchor__range dim">
        {originalRange} · {(anchor as JsxAnchor).tagName}
      </span>
      {anchor!.instance && (
        <span className="jsx-anchor__instance dim" data-testid="jsx-anchor-instance">
          实例 {anchor!.instance.kind}={anchor!.instance.value}
          {anchor!.instanceRisk === 'reorder' ? '（重排后可能失效）' : ''}
        </span>
      )}
    </div>
  ) : null;

  return (
    <div className="jsx-anchor" data-testid="note-jsx">
      {statusLabel && (
        <span
          className={`jsx-anchor__badge jsx-anchor__badge--${statusLabel.tone}`}
          data-testid="jsx-anchor-status"
        >
          {statusLabel.text}
        </span>
      )}

      {hasAnchor && !originalAsHistory && originalBlock}

      {showCurrent && (status === 'exact' || status === 'moved' || status === 'formatted' || status === 'edited') && (
        <div className="jsx-anchor__current" data-testid="note-jsx-current">
          <span className="jsx-anchor__label dim">当前定义</span>
          <code className="jsx-anchor__loc">{`${current.file}:${current.line}:${current.column}`}</code>
          {changeLabel && <span className="jsx-anchor__change">{changeLabel}</span>}
        </div>
      )}

      {!inactive && instanceUnconfirmed && (
        <p className="jsx-anchor__review" data-testid="jsx-anchor-instance-unverified">
          实例按创建时记录，未在当前构建复核
          {status === 'edited' && resolution?.definition.change === 'content-changed'
            ? '；定义内容已变化'
            : ''}
          （需重新点选，原位置仅作历史记录）
        </p>
      )}

      {!inactive && infoOnly && (
        <p className="jsx-anchor__review" data-testid="jsx-anchor-info-only">
          该定义在当前构建可定位，但旧意见缺少可核对的作用域证据，不能作为当前定位；请重新点选
        </p>
      )}

      {!inactive && jumpAllowed && current && (
        <CopyCurrentLocation
          location={`${current.file}:${current.line}:${current.column}`}
        />
      )}

      {!inactive && status === 'ambiguous' && (
        <p className="jsx-anchor__review" data-testid="jsx-anchor-repick">
          {resolution?.definition.reason ?? '实例或候选无法唯一确认，请重新点选'}
        </p>
      )}
      {!inactive && status === 'unresolved' && (
        <p className="jsx-anchor__review" data-testid="jsx-anchor-review">
          {resolution?.definition.reason ?? '源码定位已失效，相关代码可能已修改'}（需复核）
        </p>
      )}
      {!inactive && status === 'structure-unavailable' && (
        <p className="jsx-anchor__review" data-testid="jsx-anchor-review">
          {resolution?.definition.reason ?? '该意见创建于定义指纹上线前，无法跨行号追踪；请重新点选'}（需复核）
        </p>
      )}
      {!inactive && status === 'build-unavailable' && (
        <p className="jsx-anchor__review" data-testid="jsx-anchor-review">
          {resolution?.definition.reason ?? '当前构建缺少源码定义表，定位暂不可用'}
        </p>
      )}

      {/* 帧锚失效提示：只说明原帧已离开原镜头，不自动跳到另一幕。 */}
      {!frame.autoJump && (
        <p className="jsx-anchor__review" data-testid="note-frame-invalid">
          原帧已失效：原第 {note.frameAnchor.absoluteFrame} 帧（原镜头 {note.frameAnchor.shotId}）
        </p>
      )}

      {hasAnchor && originalAsHistory && (
        <details className="jsx-anchor__history" data-testid="note-jsx-history">
          <summary className="dim">历史锚点（创建时记录，只读）</summary>
          {originalBlock}
        </details>
      )}
    </div>
  );
};
