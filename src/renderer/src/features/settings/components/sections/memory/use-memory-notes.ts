import type { MemoryNotesCommand, MemoryNotesScope } from '@shared/types/memory-notes-page'
import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

const MEMORY_NOTES_QUERY_KEY = 'memory-notes'
const MEMORY_ACTIVITY_QUERY_KEY = ['memory-activity'] as const

function scopeKey(scope: MemoryNotesScope) {
  return scope.kind === 'personal' ? 'personal' : `project:${scope.projectPath}`
}

/**
 * Notes change away from this page all the time: an agent's save, Undo in a chat, a Session
 * deleted with its notes, another window. The page reads them again each time it opens.
 */
const READ_ON_OPEN = { refetchOnMount: 'always' } as const

function memoryNotesQueryOptions(scope: MemoryNotesScope) {
  return queryOptions({
    queryKey: [MEMORY_NOTES_QUERY_KEY, scopeKey(scope)] as const,
    queryFn: () => api.listMemoryNotes(scope),
    ...READ_ON_OPEN,
  })
}

function memoryActivityQueryOptions() {
  return queryOptions({
    queryKey: MEMORY_ACTIVITY_QUERY_KEY,
    queryFn: () => api.getMemoryActivityCounts(),
    ...READ_ON_OPEN,
  })
}

/** Every set's notes: a move changes two sets, and the folder or limit changes what each shows. */
function invalidateEveryScope(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    predicate: (query) => query.queryKey[0] === MEMORY_NOTES_QUERY_KEY,
  })
}

/** One set of notes as the Session Host groups them; read again when the window regains focus. */
export function useMemoryNotes(scope: MemoryNotesScope) {
  return useQuery(memoryNotesQueryOptions(scope))
}

/** The local counts of the last 30 days. */
export function useMemoryActivity() {
  return useQuery(memoryActivityQueryOptions())
}

/** Sends one change to the Session Host, then reads every set and the counts again. */
export function useManageMemoryNotes() {
  const queryClient = useQueryClient()
  return async (command: MemoryNotesCommand) => {
    try {
      return await api.manageMemoryNotes(command)
    } finally {
      await Promise.all([
        invalidateEveryScope(queryClient),
        queryClient.invalidateQueries({ queryKey: memoryActivityQueryOptions().queryKey }),
      ])
    }
  }
}

/** After Settings changes the folder or the limit, the page reads the notes again. */
export function useRefreshMemoryNotes() {
  const queryClient = useQueryClient()
  return () => invalidateEveryScope(queryClient)
}
