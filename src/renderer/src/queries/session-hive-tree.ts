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
import { refetchFailedReadOnFocus, retryFailedRead } from './failed-read-retry'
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
    refetchInterval: (query) => retryFailedRead(query),
    refetchOnWindowFocus: refetchFailedReadOnFocus,
  })
}

/** A cached Hive tree's entry in the index: its Queen, and every Session its pages held. */
interface IndexedHiveTree {
  readonly data: InfiniteData<HiveTreePage> | undefined
  readonly rootId: string | null
  readonly sessionIds: ReadonlySet<string>
}

/**
 * Which cached Hive trees hold each Session, kept from the query cache's events so a lookup costs
 * the same however large the cache or the Hive (#542). Before it, every consumer scanned every
 * cached query, and every tree's members, on every query-cache event.
 */
interface HiveTreeIndex {
  readonly trees: Map<string, IndexedHiveTree>
  /** Session id → ids of the tree keys that hold it, in the order they were read. */
  readonly holders: Map<string, Set<string>>
  readonly listeners: Set<() => void>
}

const hiveTreeIndexes = new WeakMap<QueryClient, HiveTreeIndex>()

function isQueryKey(value: unknown): value is readonly unknown[] {
  return Array.isArray(value)
}

/** The id of a Hive tree query key (`['sessionHives', id, 'tree']`), or null for any other key. */
function hiveTreeKeyId(queryKey: unknown) {
  if (!isQueryKey(queryKey)) return null
  const [root, id, scope] = queryKey
  return root === queryKeys.sessionHives[0] && scope === 'tree' && typeof id === 'string'
    ? id
    : null
}

function heldSessionIds(pages: readonly HiveTreePage[], previous: IndexedHiveTree | undefined) {
  const held = new Set<string>()
  for (const page of pages) {
    if (page.root) held.add(page.root.id)
    for (const member of page.members) held.add(member.id)
  }
  // A Host resync trims a tree to its first page until it is read again. A member of a dropped
  // page is still in the Hive: it keeps its tree while pages remain unread, or it would fall back
  // to its own key and paint an empty Hive panel.
  if (previous && pages.at(-1)?.nextCursor !== undefined) {
    for (const id of previous.sessionIds) held.add(id)
  }
  return held
}

function releaseHolder(index: HiveTreeIndex, sessionId: string, treeId: string) {
  const holders = index.holders.get(sessionId)
  holders?.delete(treeId)
  if (holders?.size === 0) index.holders.delete(sessionId)
}

/** Re-reads one tree query into the index; true when its data changed. */
function indexHiveTree(index: HiveTreeIndex, queryClient: QueryClient, id: string) {
  const previous = index.trees.get(id)
  const data = queryClient.getQueryData<InfiniteData<HiveTreePage>>(
    queryKeys.sessionHiveTree(SessionId(id)),
  )
  if (previous?.data === data) return false
  const sessionIds = heldSessionIds(data?.pages ?? [], previous)
  for (const sessionId of previous?.sessionIds ?? []) {
    if (!sessionIds.has(sessionId)) releaseHolder(index, sessionId, id)
  }
  for (const sessionId of sessionIds) {
    const holders = index.holders.get(sessionId) ?? new Set<string>()
    holders.add(id)
    index.holders.set(sessionId, holders)
  }
  index.trees.set(id, { data, rootId: hiveTreeRoot(data?.pages)?.id ?? null, sessionIds })
  return true
}

function forgetHiveTree(index: HiveTreeIndex, id: string) {
  const tree = index.trees.get(id)
  if (!tree) return false
  for (const sessionId of tree.sessionIds) releaseHolder(index, sessionId, id)
  index.trees.delete(id)
  return true
}

function hiveTreeIndex(queryClient: QueryClient) {
  const existing = hiveTreeIndexes.get(queryClient)
  if (existing) return existing
  const index: HiveTreeIndex = { trees: new Map(), holders: new Map(), listeners: new Set() }
  const cache = queryClient.getQueryCache()
  for (const query of cache.findAll({ queryKey: queryKeys.sessionHives })) {
    const id = hiveTreeKeyId(query.queryKey)
    if (id !== null) indexHiveTree(index, queryClient, id)
  }
  // Only a tree's data changes the answer; fetch-state and observer events leave it alone.
  cache.subscribe((event) => {
    const id = hiveTreeKeyId(event.query.queryKey)
    if (id === null) return
    const changed =
      event.type === 'removed'
        ? forgetHiveTree(index, id)
        : (event.type === 'added' || event.type === 'updated') &&
          indexHiveTree(index, queryClient, id)
    if (changed) for (const listener of index.listeners) listener()
  })
  hiveTreeIndexes.set(queryClient, index)
  return index
}

/** Calls `onChange` when a cached Hive tree's data changes, and never for any other query. */
export function subscribeHiveTrees(queryClient: QueryClient, onChange: () => void) {
  const { listeners } = hiveTreeIndex(queryClient)
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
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
  const index = hiveTreeIndex(queryClient)
  let holder: string | null = null
  for (const id of index.holders.get(sessionId) ?? []) {
    if (index.trees.get(id)?.rootId === id) return SessionId(id)
    holder ??= id
  }
  return holder === null ? sessionId : SessionId(holder)
}

/**
 * The Hive tree of `sessionId`, shared by every Session of that Hive (see `hiveTreeQueryId`).
 * The id follows the query cache, so a tree that arrives later is picked up.
 */
export function useSessionHiveTreeQuery(sessionId: string | null, enabled = true) {
  const queryClient = useQueryClient()
  const id = useSyncExternalStore(
    // Batched: a query added while a component renders must not update another one mid-render.
    (onStoreChange) => subscribeHiveTrees(queryClient, notifyManager.batchCalls(onStoreChange)),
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

export function hiveTreeRoot(pages: readonly HiveTreePage[] | undefined) {
  return pages?.[0]?.root ?? null
}
