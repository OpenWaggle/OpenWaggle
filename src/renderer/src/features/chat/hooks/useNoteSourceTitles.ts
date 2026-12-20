import { SessionId } from '@shared/types/brand'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/**
 * The titles of the Sessions notes came from, read once a row that names them is opened. A
 * deleted Session has none, and its notes read as from a deleted Chat (#622).
 */
export function useNoteSourceTitles(sessionIds: readonly string[], enabled: boolean) {
  const ids = [...new Set(sessionIds)].sort()
  const { data } = useQuery(
    queryOptions({
      queryKey: ['memory', 'note-source-titles', ids] as const,
      queryFn: async () => {
        const sessions = await api.listSessionsByIds(ids.map(SessionId))
        return new Map(sessions.map((session) => [String(session.id), session.title]))
      },
      enabled: enabled && ids.length > 0,
    }),
  )
  return data ?? null
}

/** Where a note came from, as its row says it; null until the titles are read. */
export function noteSourceLabel(
  sourceSessionId: string | undefined,
  titles: ReadonlyMap<string, string> | null,
  currentSessionId: string | null,
) {
  if (sourceSessionId === undefined) return 'written on the Memory page'
  if (sourceSessionId === currentSessionId) return 'from this conversation'
  if (titles === null) return null
  const title = titles.get(sourceSessionId)
  return title === undefined ? 'from a deleted Chat' : `from “${title}”`
}
