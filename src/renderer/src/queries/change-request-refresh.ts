import type { ChangeRequestWindowReadOptions } from '@shared/types/change-request-page'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { type QueryClient, type QueryKey, useQueryClient } from '@tanstack/react-query'
import { changeRequestPageKeys } from './change-request-page-keys'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * Keeping the Pull requests page current (ADR 0108). While a detail is shown in a visible window,
 * its detail and checks are read again every minute and when the window is shown again
 * (`LIVE_READ`); no timer runs without a detail.
 *
 * The page's Refresh: the Host's change-request service caches a read for 10 s, so reading a
 * query again could answer what the window already shows. A refresh marks what it reads again as
 * fresh while its reads run: each one then asks the Host with `{ fresh: true }`, which drops the
 * cached answer first. Every other read goes through the cache.
 */

/** The read options a fresh read passes, and those of any other read (none). */
const FRESH_ARGUMENTS: [ChangeRequestWindowReadOptions] = [{ fresh: true }]
const CACHED_ARGUMENTS: [] = []

/** How often a shown detail and its checks are read again; the Host's watch polls every 2 min. */
const LIVE_READ_MS = 60_000

/**
 * React Query's options for the detail and checks of the request a page shows: read every
 * `LIVE_READ_MS` while the window is visible (React Query's focus), and on its return when stale.
 */
export const LIVE_READ = {
  refetchInterval: LIVE_READ_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
} as const

/** Refreshes in flight: per request URL, and for the lists and the figure. */
const freshUrls = new Map<string, number>()
let freshLists = 0

/** The read options a read of `url` passes: `{ fresh: true }` while a refresh of it runs. */
export function freshReadArguments(url: string) {
  return freshUrls.has(url) ? FRESH_ARGUMENTS : CACHED_ARGUMENTS
}

/** The read options a list or figure read passes, as `freshReadArguments`. */
export function freshListArguments() {
  return freshLists > 0 ? FRESH_ARGUMENTS : CACHED_ARGUMENTS
}

/** The read options a single-host progressive list read passes, with `fresh` during Refresh. */
export function hostListArguments(host: string) {
  const args: [ChangeRequestWindowReadOptions] =
    freshLists > 0 ? [{ fresh: true, host }] : [{ host }]
  return args
}

function isReadOf(queryKey: QueryKey, url: string) {
  return queryKey[0] === changeRequestQueryKeys.changeRequestReads[0] && queryKey[1] === url
}

/** Whether a linked-Sessions read names the request at `url` (they hold no cache to skip). */
function namesRequest(queryKey: QueryKey, url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  const [root, keys] = queryKey
  return (
    identity !== null &&
    root === changeRequestPageKeys.linkedSessionsRoot[0] &&
    Array.isArray(keys) &&
    keys.includes(linkedChangeRequestKey(identity))
  )
}

/**
 * Runs `read` with the reads of `url` it starts marked fresh: each asks the Host with
 * `{ fresh: true }`, past the 10 s cache. Resolves with what `read` resolves.
 */
export async function readingFresh<T>(url: string, read: () => Promise<T>) {
  freshUrls.set(url, (freshUrls.get(url) ?? 0) + 1)
  try {
    return await read()
  } finally {
    const left = (freshUrls.get(url) ?? 1) - 1
    if (left > 0) freshUrls.set(url, left)
    else freshUrls.delete(url)
  }
}

async function refreshRequest(queryClient: QueryClient, url: string) {
  await readingFresh(url, async () => {
    const predicate = (query: { readonly queryKey: QueryKey }) =>
      isReadOf(query.queryKey, url) || namesRequest(query.queryKey, url)
    // A section shown nowhere is read again, through the cache, when a screen shows it.
    await queryClient.invalidateQueries({ predicate, refetchType: 'none' })
    await queryClient.refetchQueries({ predicate, type: 'active' })
  })
}

async function refreshLists(queryClient: QueryClient) {
  freshLists += 1
  try {
    await Promise.all(
      [changeRequestPageKeys.lists, changeRequestPageKeys.figure].map(async (queryKey) => {
        await queryClient.invalidateQueries({ queryKey, refetchType: 'none' })
        await queryClient.refetchQueries({ queryKey, type: 'active' })
      }),
    )
  } finally {
    freshLists -= 1
  }
}

/**
 * `refresh(url)` reads every shown section of the request at `url` again past the Host's cache
 * (the page's detail, files, commits and the rest, and the checks and conversation), and the
 * Sessions that link it (whether each is on its branch, for "Open in Changes"), and resolves
 * when they answered. A failure shows in its own section, like the failure of any other read.
 */
export function useRefreshChangeRequest() {
  const queryClient = useQueryClient()
  return (url: string) => refreshRequest(queryClient, url)
}

/**
 * `refresh()` reads the shown lists (every first and next page) and the Sidebar's figure again
 * past the Host's cache, and resolves when they answered. The page's Refresh calls it with
 * `useRefreshChangeRequest`'s.
 */
export function useRefreshChangeRequestLists() {
  const queryClient = useQueryClient()
  return () => refreshLists(queryClient)
}
