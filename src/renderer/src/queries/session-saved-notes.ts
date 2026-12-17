import type { SessionId } from '@shared/types/brand'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/**
 * The notes these Sessions saved, which their delete confirmation lists and offers to delete with
 * them (#622 decision 9). A failed read counts as none, so the confirmation offers nothing to
 * delete and the notes stay.
 */
export async function readSessionSavedNotes(sessionIds: readonly SessionId[]) {
  try {
    return await api.listSessionSavedNotes([...sessionIds])
  } catch {
    return []
  }
}

/** The same notes for an open dialog, read again each time it opens. */
export function sessionSavedNotesQueryOptions(sessionIds: readonly SessionId[]) {
  return queryOptions({
    queryKey: ['session-saved-notes', ...sessionIds.map(String)],
    queryFn: () => readSessionSavedNotes(sessionIds),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}
