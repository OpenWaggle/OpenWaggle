import type { SessionId } from '@shared/types/brand'
import type { NoteChange, NoteChangeState } from '@shared/types/memory'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

/** Every note change row's state; an Undo anywhere can change another row's notes. */
const NOTE_CHANGE_STATE_KEY = ['memory', 'note-change-state'] as const
/** A row's state is read again when the window regains focus, at most this often. */
const NOTE_CHANGE_STATE_STALE_MS = 30_000

function noteChangeStateOptions(
  sessionId: SessionId | null,
  toolCallId: string,
  change: NoteChange,
) {
  return queryOptions({
    queryKey: [...NOTE_CHANGE_STATE_KEY, sessionId, toolCallId, change] as const,
    queryFn: () =>
      sessionId === null
        ? Promise.resolve<NoteChangeState>('unavailable')
        : api.getSessionNoteChangeState({ sessionId: String(sessionId), toolCallId, change }),
    enabled: sessionId !== null,
    staleTime: NOTE_CHANGE_STATE_STALE_MS,
  })
}

/**
 * A save that finishes while its row is on screen may have changed the notes an earlier row
 * names (a correction replaces the note a save row shows): read every row's state again once. A
 * row mounted with its result already there does not.
 */
export function useRefreshNoteChangesOnResult(hasResult: boolean) {
  const queryClient = useQueryClient()
  const hadResult = useRef(hasResult)
  useEffect(() => {
    if (!hasResult || hadResult.current) return
    hadResult.current = true
    void queryClient.invalidateQueries({ queryKey: NOTE_CHANGE_STATE_KEY })
  }, [hasResult, queryClient])
}

/**
 * Where a `save_note` row's change stands, read from the Host's notes: a row that was undone, or
 * whose notes changed in another Session or in Settings, says so after a reload too. Undo and
 * Restore run in the Host outside any Run (#622 decision 20).
 */
export function useNoteChange(sessionId: SessionId | null, toolCallId: string, change: NoteChange) {
  const queryClient = useQueryClient()
  const options = noteChangeStateOptions(sessionId, toolCallId, change)
  const { data: state } = useQuery(options)
  const revert = useMutation({
    mutationFn: (action: 'undo' | 'restore') =>
      api.revertSessionNoteChange({ sessionId: String(sessionId), toolCallId, change, action }),
    onSuccess: (result) => {
      queryClient.setQueryData(options.queryKey, result.state)
      void queryClient.invalidateQueries({ queryKey: NOTE_CHANGE_STATE_KEY })
    },
  })
  const failure = revert.error ? ipcErrorMessage(revert.error) : null
  return {
    state: state ?? null,
    pending: revert.isPending,
    /** Why the last Undo or Restore changed nothing, quietly. */
    message: revert.data?.message ?? failure,
    revert: (action: 'undo' | 'restore') => revert.mutate(action),
  }
}
