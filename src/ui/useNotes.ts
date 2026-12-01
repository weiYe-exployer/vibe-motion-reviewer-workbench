/** 意见状态与派生锚定（浏览器侧 hook）。
 *
 * - 读取 `/api/feedback`，本地保留 notes；
 * - 用 `deriveAnchor` 计算每条意见在当前时间轴下的状态（历史复核提示）；
 * - 增删改后重新拉取，保证与服务端真值一致。
 */

import React from 'react';
import type {Note, NoteInput} from '../shared/types.ts';
import type {Timeline} from '../shared/frame-anchor.ts';
import {deriveAnchor, type AnchorDerivation} from '../shared/frame-anchor.ts';
import {ApiError, createNote, deleteNote, getFeedback, updateNote} from './client.ts';

export type AnchorView = AnchorDerivation;

export type NotesState = {
  notes: Note[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  create: (input: NoteInput) => Promise<Note>;
  update: (input: NoteInput) => Promise<Note>;
  remove: (id: string) => Promise<void>;
  anchorOf: (note: Note) => AnchorView;
};

export function useNotes(
  timelines: Record<string, Timeline | null>,
  timelineSource: Record<string, string>,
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

  return {notes, loading, error, reload, create, update, remove, anchorOf};
}
