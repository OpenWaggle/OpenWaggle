import { SessionId } from '@shared/types/brand'
import {
  type InfiniteData,
  infiniteQueryOptions,
  notifyManager,
  type QueryClient,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { api } from '@/shared/lib/ipc'
import { queryKeys } from './query-keys'
import type { HiveSession } from './session-hive-contract'

/**
 * One keyset page of a Hive under its Queen, at any depth (ADR 0051).
 *
 * The tree query nests under the `sessionHives` key root, so the shared Hive event
 * subscription (`useSessionHiveInvalidation`) keeps it fresh with no second listener.
 */
export interface HiveTreePage {
  readonly root: HiveSession | null
  readonly members: readonly HiveSession[]
  /** Members and the Queen, across every page, that need you; each page reports the total. */
  readonly needsYouCount: number
  readonly nextCursor?: string
}

const HIVE_TREE_PAGE_SIZE = 50

export async function readSessionHiveTreePage(sessionId: SessionId, cursor?: string) {
  const page = await api.listHiveTreeSessionCatalogPage(sessionId, HIVE_TREE_PAGE_SIZE, cursor)
  // A Host that answers with members but no root cannot render a Hive; refuse the page rather
  // than silently showing a Queenless list.
  if (page.root === null && page.members.length > 0) {
    throw new Error('Hive tree page is missing its Queen.')
  }
  return page
}

export function sessionHiveTreeQueryOptions(sessionId: SessionId) {
  return infiniteQueryOptions<
    HiveTreePage,
    Error,
    InfiniteData<HiveTreePage>,
    ReturnType<typeof queryKeys.sessionHiveTree>,
    string | undefined
  >({
    queryKey: queryKeys.sessionHiveTree(sessionId),
    queryFn: ({ pageParam }) => readSessionHiveTreePage(sessionId, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor,
  })
}

function hiveTreeHolds(pages: readonly HiveTreePage[], sessionId: SessionId) {
  return pages.some(
    (page) => page.root?.id === sessionId || page.members.some((member) => member.id === sessionId),
  )
}

/**
 * The id to read `sessionId`'s Hive tree under: a cached tree that already holds it, preferring
 * the one read for its Queen, or else `sessionId` itself.
 *
 * Every Session of a Hive shows the same tree, and the Host finds the Hive from any of them, so
 * opening a member must not start an empty read of the tree on screen. Keyed by the open Session,
 * each member's first visit painted an empty Hive panel until the Host answered.
 */
export function hiveTreeQueryId(queryClient: QueryClient, sessionId: SessionId) {
  let holder: SessionId | null = null
  for (const [key, data] of queryClient.getQueriesData<InfiniteData<HiveTreePage>>({
    queryKey: queryKeys.sessionHives,
  })) {
    const [, id, scope] = key
    if (scope !== 'tree' || typeof id !== 'string' || !data) continue
    if (!hiveTreeHolds(data.pages, sessionId)) continue
    if (hiveTreeRoot(data.pages)?.id === id) return SessionId(id)
    holder ??= SessionId(id)
  }
  return holder ?? sessionId
}

/**
 * The Hive tree of `sessionId`, shared by every Session of that Hive (see `hiveTreeQueryId`).
 * The id follows the query cache, so a tree that arrives later is picked up.
 */
export function useSessionHiveTreeQuery(sessionId: string | null, enabled = true) {
  const queryClient = useQueryClient()
  const id = useSyncExternalStore(
    (onStoreChange) =>
      queryClient.getQueryCache().subscribe(notifyManager.batchCalls(onStoreChange)),
    () => hiveTreeQueryId(queryClient, SessionId(sessionId ?? '')),
  )
  return useInfiniteQuery({
    ...sessionHiveTreeQueryOptions(id),
    enabled: enabled && sessionId !== null,
  })
}

/** All members read so far, Queen excluded. */
export function hiveTreeMembers(pages: readonly HiveTreePage[] | undefined) {
  const session: readonly HiveSession[] = pages?.flatMap((page) => page.members) ?? []
  return session
}

/**
 * Whether anything in the Hive, on any page, needs you (ADR 0059). Every page carries the
 * Hive-wide total as of its own read; the last page is the most recently read, so its total is
 * the freshest.
 */
export function hiveTreeNeedsYou(pages: readonly HiveTreePage[] | undefined) {
  return (pages?.at(-1)?.needsYouCount ?? 0) > 0
}

/**
 * True for a live Queen or Worker Session; legacy task-runner ancestry is not a Hive. The Panel
 * rail and the Hive panel both read it, so they agree on where the Hive panel applies.
 */
export function lineageInHive(
  lineage: { readonly role: string; readonly historical?: boolean } | null | undefined,
) {
  return (
    lineage !== undefined &&
    lineage !== null &&
    lineage.role !== 'independent' &&
    lineage.historical !== true
  )
}

export function hiveTreeRoot(pages: readonly HiveTreePage[] | undefined) {
  return pages?.[0]?.root ?? null
}
