import type {
  MemoryNotesCommand,
  MemoryNotesCopyRequest,
  MemoryNotesScope,
} from '@shared/types/memory-notes-page'
import type { MemoryProvidersUpdate } from '@shared/types/memory-providers'
import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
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

const MEMORY_PROVIDERS_QUERY_KEY = ['memory-providers'] as const
const MEMORY_PROVIDER_NOTES_COUNT_KEY = 'memory-provider-notes-count'

function memoryProvidersQueryOptions() {
  return queryOptions({
    queryKey: MEMORY_PROVIDERS_QUERY_KEY,
    queryFn: () => api.listMemoryProviders(),
    // An extension starts, stops or finishes its setup while the page is closed.
    ...READ_ON_OPEN,
  })
}

/** Comb and the extension Memory providers: which are on, their status, where new notes go. */
export function useMemoryProviders() {
  return useQuery(memoryProvidersQueryOptions())
}

/**
 * Turns a provider on or off, or saves new notes to another. A provider turned on or off adds or
 * takes away its notes, so the notes are read again with the providers.
 */
export function useUpdateMemoryProviders() {
  const queryClient = useQueryClient()
  return async (update: MemoryProvidersUpdate) => {
    try {
      const result = await api.updateMemoryProviders(update)
      if (result.kind === 'done') queryClient.setQueryData(MEMORY_PROVIDERS_QUERY_KEY, result.page)
      return result
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: MEMORY_PROVIDERS_QUERY_KEY }),
        invalidateEveryScope(queryClient),
      ])
    }
  }
}

/** How many Personal notes a copy from `providerKey` would take; idle while it is null. */
export function useMemoryProviderNotesCount(providerKey: string | null) {
  return useQuery(
    queryOptions({
      queryKey: [MEMORY_PROVIDER_NOTES_COUNT_KEY, providerKey] as const,
      queryFn: () => api.countMemoryProviderNotes(providerKey ?? ''),
      enabled: providerKey !== null,
      ...READ_ON_OPEN,
    }),
  )
}

/** Copies one provider's Personal notes into another, then reads the notes and counts again. */
export function useCopyMemoryNotes() {
  const queryClient = useQueryClient()
  return async (request: MemoryNotesCopyRequest) => {
    try {
      return await api.copyMemoryNotes(request)
    } finally {
      await Promise.all([
        invalidateEveryScope(queryClient),
        queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] === MEMORY_PROVIDER_NOTES_COUNT_KEY,
        }),
      ])
    }
  }
}

/** Other tools' memory files the Session Host finds, read again each time the dialog opens. */
export function useMemoryImportSources() {
  return useQuery(
    queryOptions({
      queryKey: ['memory-import-sources'] as const,
      queryFn: () => api.listMemoryImportSources(),
      ...READ_ON_OPEN,
    }),
  )
}

/** Minimum interval between event-driven refreshes so a busy watcher cannot flood the Host. */
const PROVIDER_CHANGE_THROTTLE_MS = 2000

/**
 * Reads the providers and every set's notes again when an extension changed them (ADR 0097): it
 * registered or removed a provider, or called `sdk.memory.notifyChanged` after its files changed.
 * A window that missed the event, because it resynced with the Host, reads them again too. An open
 * Session does not follow: it sees the new notes at its next Run or search.
 */
export function useRefreshOnMemoryProviderChanges() {
  const queryClient = useQueryClient()
  useEffect(() => {
    let lastRefreshAt = Number.NEGATIVE_INFINITY
    let trailingTimer: ReturnType<typeof setTimeout> | null = null

    const clearTrailing = () => {
      if (trailingTimer === null) return
      clearTimeout(trailingTimer)
      trailingTimer = null
    }

    const refresh = () => {
      clearTrailing()
      lastRefreshAt = Date.now()
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: MEMORY_PROVIDERS_QUERY_KEY }),
        invalidateEveryScope(queryClient),
        queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] === MEMORY_PROVIDER_NOTES_COUNT_KEY,
        }),
      ])
    }

    const scheduleRefresh = () => {
      const elapsed = Date.now() - lastRefreshAt
      if (elapsed >= PROVIDER_CHANGE_THROTTLE_MS) {
        refresh()
        return
      }
      if (trailingTimer !== null) return
      trailingTimer = setTimeout(() => {
        trailingTimer = null
        refresh()
      }, PROVIDER_CHANGE_THROTTLE_MS - elapsed)
    }

    const unsubscribeEvents = api.onSessionHostEvent((event) => {
      if (event.payload.kind === 'memory-providers-changed') scheduleRefresh()
    })
    const unsubscribeResync = api.onSessionHostResyncRequired(refresh)
    return () => {
      clearTrailing()
      unsubscribeEvents()
      unsubscribeResync()
    }
  }, [queryClient])
}
