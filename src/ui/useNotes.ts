/** 意见状态与派生锚定（浏览器侧 hook）。
 *
 * - 读取 `/api/feedback`，本地保留 notes；
 * - 原生序列锚点按序列目录判定（R11-SEQ-04，六态）；
 * - 旧锚点（非 `seq:`）**只读展示**，不参与序列校验、不标「需复核」；
 * - 增删改后重新拉取，保证与服务端真值一致。
 */

import React from 'react';
import type {AnchorResolution, Note, NoteInput} from '../shared/types.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import {resolveAnchor} from '../shared/jsx-manifest.ts';
import {
  isNativeAnchor,
  resolveNativeAnchor,
  type NativeOutcome,
  type SequenceCatalog,
} from '../shared/sequence-anchor.ts';
import {
  ApiError,
  completeNote,
  createNote,
  deleteNote,
  getFeedback,
  handoffNote,
  reopenNote,
  supersedeNote,
  updateNote,
  withdrawNote,
} from './client.ts';

export type OutcomeSeverity = 'none' | 'info' | 'error';

/** 单条意见的锚定视图（原生序列六态 + 旧锚点只读态）。 */
export type AnchorView = {
  /** 原生锚点六态；旧锚点固定 `legacy`。 */
  outcome: NativeOutcome | 'legacy';
  severity: OutcomeSeverity;
  /** error 级为 true；info 级不算「需人工复核」。 */
  needsReview: boolean;
  /** 相对帧按当前窗口实时重算；无窗口时为存储值。 */
  relativeFrame: number;
  /** 原样保留的存储值（读路径绝不回写）。 */
  derived: Note['frameAnchor'];
  /** 是否原生序列锚点（`seq:` 前缀）。 */
  native: boolean;
  /** 合成级哨兵（`shotId === compositionId`）。 */
  compositionLevel: boolean;
};

export type FrameResolution = {
  stored: Note['frameAnchor'];
  derived: Note['frameAnchor'];
  outcome: AnchorView['outcome'];
  severity: OutcomeSeverity;
  /** 仅非 error 级为 true（决策 4：帧锚失效时不得自动跳到另一幕）。 */
  autoJump: boolean;
};

export type NotesState = {
  notes: Note[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  create: (input: NoteInput) => Promise<Note>;
  update: (input: NoteInput) => Promise<Note>;
  remove: (id: string) => Promise<void>;
  handoff: (id: string, revision: number) => Promise<void>;
  withdraw: (id: string, revision: number) => Promise<void>;
  supersede: (id: string, by: string, revision: number) => Promise<void>;
  complete: (id: string, expectedRevision: number, summary: string) => Promise<void>;
  reopen: (id: string, expectedRevision: number) => Promise<void>;
  anchorOf: (note: Note) => AnchorView;
  resolutionOf: (note: Note) => AnchorResolution | null;
  frameResolutionOf: (note: Note) => FrameResolution;
};

export function useNotes(
  catalog: SequenceCatalog,
  jsxManifest: JsxManifest | null = null,
): NotesState {
  const [notes, setNotes] = React.useState<Note[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const reload = React.useCallback(async () => {
    setLoading(true);
    try {
      const payload = await getFeedback();
      setNotes(payload.notes);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const create = React.useCallback(
    async (input: NoteInput) => {
      const note = await createNote(input);
      await reload();
      return note;
    },
    [reload],
  );

  const update = React.useCallback(
    async (input: NoteInput) => {
      const note = await updateNote(input);
      await reload();
      return note;
    },
    [reload],
  );

  const remove = React.useCallback(
    async (id: string) => {
      await deleteNote(id);
      await reload();
    },
    [reload],
  );

  const handoff = React.useCallback(
    async (id: string, revision: number) => {
      await handoffNote(id, revision);
      await reload();
    },
    [reload],
  );

  const withdraw = React.useCallback(
    async (id: string, revision: number) => {
      await withdrawNote(id, revision);
      await reload();
    },
    [reload],
  );

  const supersede = React.useCallback(
    async (id: string, by: string, revision: number) => {
      await supersedeNote(id, by, revision);
      await reload();
    },
    [reload],
  );

  const anchorOf = React.useCallback(
    (note: Note): AnchorView => {
      if (!isNativeAnchor(note.frameAnchor)) {
        // 旧锚点只读：不校验、不标需复核、不改字节（设计 §5.2）。
        return {
          outcome: 'legacy',
          severity: 'none',
          needsReview: false,
          relativeFrame: note.frameAnchor.shotRelativeFrame,
          derived: note.frameAnchor,
          native: false,
          compositionLevel: note.frameAnchor.shotId === note.compositionId,
        };
      }
      const resolved = resolveNativeAnchor({
        stored: note.frameAnchor,
        catalog:
          catalog.compositionId === note.compositionId
            ? catalog
            : {compositionId: note.compositionId, nodes: [], scan: 'scanning' as const},
      });
      return {
        outcome: resolved.outcome,
        severity: resolved.severity,
        needsReview: resolved.needsReview,
        relativeFrame: resolved.relativeFrame,
        derived: resolved.derived,
        native: true,
        compositionLevel: false,
      };
    },
    [catalog],
  );

  const frameResolutionOf = React.useCallback(
    (note: Note): FrameResolution => {
      const anchor = anchorOf(note);
      return {
        stored: note.frameAnchor,
        derived: anchor.derived,
        outcome: anchor.outcome,
        severity: anchor.severity,
        // 只有 info / none 级才允许自动跳帧；error 级一律不跳，避免落到另一幕。
        autoJump: anchor.severity !== 'error',
      };
    },
    [anchorOf],
  );

  const resolutionOf = React.useCallback(
    (note: Note): AnchorResolution | null => {
      // 已修改与历史终态：停用默认源码定位（决策 2），由 UI 只读展示原锚点。
      if (note.status !== 'open') return null;
      const anchor = note.fingerprint?.jsxAnchor ?? null;
      if (!anchor) return null;
      return resolveAnchor({anchor, manifest: jsxManifest});
    },
    [jsxManifest],
  );

  const complete = React.useCallback(
    async (id: string, expectedRevision: number, summary: string) => {
      await completeNote(id, expectedRevision, summary);
      await reload();
    },
    [reload],
  );

  const reopen = React.useCallback(
    async (id: string, expectedRevision: number) => {
      await reopenNote(id, expectedRevision);
      await reload();
    },
    [reload],
  );

  return {
    notes,
    loading,
    error,
    reload,
    create,
    update,
    remove,
    handoff,
    withdraw,
    supersede,
    complete,
    reopen,
    anchorOf,
    resolutionOf,
    frameResolutionOf,
  };
}
