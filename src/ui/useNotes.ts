/** 意见状态与派生锚定（浏览器侧 hook）。
 *
 * - 读取 `/api/feedback`，本地保留 notes；
 * - 用 `deriveAnchor` 计算每条意见在当前时间轴下的状态（历史复核提示）；
 * - 增删改后重新拉取，保证与服务端真值一致。
 */

import React from 'react';
import type {AnchorResolution, Note, NoteInput} from '../shared/types.ts';
import type {Timeline} from '../shared/frame-anchor.ts';
import {deriveAnchor, type AnchorDerivation} from '../shared/frame-anchor.ts';
import type {JsxManifest} from '../shared/jsx-manifest.ts';
import {resolveAnchor} from '../shared/jsx-manifest.ts';
import {ApiError, completeNote, createNote, deleteNote, getFeedback, handoffNote, reopenNote, supersedeNote, updateNote, withdrawNote} from './client.ts';

export type AnchorView = AnchorDerivation;

export type FrameResolution = {
  stored: Note['frameAnchor'];
  derived: Note['frameAnchor'];
  outcome: AnchorDerivation['outcome'];
  severity: AnchorDerivation['severity'];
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
  timelines: Record<string, Timeline | null>,
  timelineSource: Record<string, string>,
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
      const table = timelines[note.compositionId] ?? null;
      return deriveAnchor({
        stored: note.frameAnchor,
        compositionId: note.compositionId,
        table,
        tableInvalid: timelineSource[note.compositionId] === 'invalid',
      });
    },
    [timelines, timelineSource],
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
