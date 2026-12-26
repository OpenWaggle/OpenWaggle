import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type {
  ChangeRequestDiffFile,
  ChangeRequestDiffFiles,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import {
  useChangeRequestFiles,
  useChangeRequestPatch,
} from '@/queries/change-request-page-sections'
import { treeOrder } from './change-request-code-files'

/*
 * The Code tab's one seam to the request's files and patches, pinned to the head it opened on
 * (issue #702, story 43). The reads answer for the current head only, so this keeps every page and
 * patch it read while that head was current, reads nothing once the head moves, and starts over at
 * the new head on "Load new commits". While the head stays at the pin, the tab reads the request's
 * own paged file list, so every file can be listed; the answers carry no head, so a push is seen
 * through `moved`, and from then on no further page joins the list. Where the host reads at a
 * commit (`diffAtCommit`), a read after the head moved names the pin, so a file not read before
 * still reads as it was; at a commit GitHub compares only its first 300 files, on one page.
 */

interface PinnedReads {
  readonly url: string
  /** The head the tab shows: the first known one, moved only by "Load new commits". */
  readonly pin: string | null
  readonly pages: readonly ChangeRequestDiffFiles[]
  /** The list was read at the pin, through the host's comparison, rather than paged. */
  readonly listedAtCommit: boolean
  /** Pages the person asked for: the first, then one more for each "Load more files". */
  readonly wanted: number
  readonly patches: ReadonlyMap<string, ChangeRequestFilePatch>
}

/** Where a read stands: running, failed, or in need of the new head the person has not loaded. */
export type CodeReadState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly failure: ChangeRequestFailure }
  | { readonly kind: 'needs-new-commits' }

export type PatchRead =
  | CodeReadState
  | { readonly kind: 'ready'; readonly patch: ChangeRequestFilePatch }

const IDLE: CodeReadState = { kind: 'idle' }
const LOADING: CodeReadState = { kind: 'loading' }
const NEEDS_NEW_COMMITS: CodeReadState = { kind: 'needs-new-commits' }

function freshReads(url: string, pin: string | null) {
  const reads: PinnedReads = {
    url,
    pin,
    pages: [],
    listedAtCommit: false,
    wanted: 1,
    patches: new Map(),
  }
  return reads
}

/** A read's outcome as a state; a value still being read again may be the next head's. */
function readState(read: {
  readonly outcome: { readonly ok: true } | ChangeRequestFailure | null
  readonly refreshing: boolean
}) {
  if (read.outcome === null || read.refreshing) return LOADING
  if (read.outcome.ok) return IDLE
  const failed: CodeReadState = { kind: 'failed', failure: read.outcome }
  return failed
}

/** Every cached read of one section of the request, whatever names the read. */
function sectionPrefix(url: string, section: 'files' | 'patch') {
  return changeRequestPageKeys.section(url, section, null).slice(0, -1)
}

function patchState(
  selected: ChangeRequestDiffFile | null,
  kept: ChangeRequestFilePatch | undefined,
  blocked: boolean,
  read: Parameters<typeof readState>[0],
) {
  if (kept !== undefined) {
    const ready: PatchRead = { kind: 'ready', patch: kept }
    return ready
  }
  if (selected === null) return IDLE
  return blocked ? NEEDS_NEW_COMMITS : readState(read)
}

function usePinnedState(url: string, headCommit: string | null, atCommit: boolean) {
  const [reads, setReads] = useState(() => freshReads(url, headCommit))
  if (reads.url !== url) setReads(freshReads(url, headCommit))
  if (reads.url === url && reads.pin === null && headCommit !== null) {
    setReads((current) => (current.pin === null ? { ...current, pin: headCommit } : current))
  }
  const moved = reads.pin !== null && headCommit !== null && headCommit !== reads.pin
  /** The pin a read names once the head moved, where the host reads at a commit. */
  const at = atCommit && moved && reads.pin !== null ? reads.pin : undefined
  /** Reads wait for "Load new commits": the head moved and the host reads only the current one. */
  const blocked = moved && !atCommit
  return { reads, setReads, moved, at, blocked }
}

type PinnedStateApi = ReturnType<typeof usePinnedState>

/**
 * Why the list ends before the request's last file with no page to ask for: GitHub compares only
 * its first 300 files at a commit, the head moved (pages left unread, or files its new commits
 * added), or the host lists no more. Null while a page waits for "Load more files". The tab says
 * so where the total is known.
 */
export type ListCutShort = 'at-commit' | 'moved' | 'host-limit'

/**
 * Why the read pages end where they do: null while one more waits or none was read. Once the head
 * moved, a list read at the head is short by the new commits' files, whether or not a page was left
 * over; a host's own limit shows again after "Load new commits".
 */
function cutShortOf(reads: PinnedReads, moved: boolean) {
  const lastPage = reads.pages.at(-1)
  const none: ListCutShort | null = null
  if (lastPage === undefined) return none
  const reason: ListCutShort | null = reads.listedAtCommit
    ? 'at-commit'
    : moved
      ? 'moved'
      : lastPage.nextCursor === null
        ? 'host-limit'
        : null
  return reason
}

/** The person asked for a page not read yet, and one can still be read at the pin. */
function wantsNextPage(reads: PinnedReads, blocked: boolean, more: boolean) {
  if (blocked || reads.pages.length >= reads.wanted) return false
  return reads.pages.length === 0 || more
}

function pageReadState(wantsPage: boolean, read: Parameters<typeof readState>[0]) {
  return wantsPage ? readState(read) : IDLE
}

/** The pages of files at the pin: the first, then each one the person asked for. */
function usePinnedPages(url: string, { reads, setReads, at, blocked, moved }: PinnedStateApi) {
  const lastPage = reads.pages.at(-1)
  const cursor = lastPage?.nextCursor ?? null
  // Once the head moved, the next page would list the new head's files: the list stops.
  const more = cursor !== null && !moved
  const wantsPage = wantsNextPage(reads, blocked, more)
  const filesRead = useChangeRequestFiles(wantsPage ? url : null, cursor, at)
  const outcome = filesRead.outcome
  if (wantsPage && outcome?.ok === true && !filesRead.refreshing) {
    const count = reads.pages.length
    // The first page says how the list is read: at the pin, or paged at the current head.
    const listedAtCommit = reads.listedAtCommit || (count === 0 && at !== undefined)
    setReads((current) =>
      current.pages.length === count
        ? { ...current, pages: [...current.pages, outcome.value], listedAtCommit }
        : current,
    )
  }
  const pageState =
    blocked && reads.pages.length === 0 ? NEEDS_NEW_COMMITS : pageReadState(wantsPage, filesRead)
  return { pageState, hasMore: more, cutShort: cutShortOf(reads, moved) }
}

/** The opened file's patch: kept once read at the pin, and not read once the head moved. */
function usePinnedPatch(
  url: string,
  { reads, setReads, at, blocked }: PinnedStateApi,
  selected: ChangeRequestDiffFile | null,
) {
  const kept = selected === null ? undefined : reads.patches.get(selected.path)
  const readsPatch = selected !== null && kept === undefined && !blocked
  const patchRead = useChangeRequestPatch(
    readsPatch ? url : null,
    selected?.path ?? null,
    selected?.previousPath ?? undefined,
    at,
  )
  const outcome = patchRead.outcome
  if (readsPatch && outcome?.ok === true && !patchRead.refreshing) {
    const path = selected.path
    setReads((current) =>
      current.patches.has(path)
        ? current
        : { ...current, patches: new Map(current.patches).set(path, outcome.value) },
    )
  }
  return patchState(selected, kept, blocked, patchRead)
}

/**
 * The request's files and the patch of the file the person opened (`requestedPath`, or the tree's
 * first file), pinned to the head the tab opened on. `atCommit` is the host's `diffAtCommit`.
 */
export function usePinnedCodeReads(
  url: string,
  headCommit: string | null,
  requestedPath: string | null,
  atCommit = false,
) {
  const queryClient = useQueryClient()
  const pinned = usePinnedState(url, headCommit, atCommit)
  const { reads, setReads, moved } = pinned
  const files = treeOrder(reads.pages.flatMap((page) => page.files))
  const selected = files.find((file) => file.path === requestedPath) ?? files[0] ?? null
  const { pageState, hasMore, cutShort } = usePinnedPages(url, pinned)
  const patch = usePinnedPatch(url, pinned, selected)

  return {
    pin: reads.pin,
    /** The head moved past the pin: the tab offers "Load new commits". */
    moved,
    /** Every file read so far, in the file tree's order. */
    files,
    selected,
    /** The patches read at the pin, by path. */
    patches: reads.patches,
    /** The first page, or the next one the person asked for. */
    pageState,
    firstPageRead: reads.pages.length > 0,
    hasMore,
    /** Why no page follows the last one read, when the request may change more files. */
    cutShort,
    patch,
    loadMore: () => setReads((current) => ({ ...current, wanted: current.pages.length + 1 })),
    retryFiles: () => void queryClient.invalidateQueries({ queryKey: sectionPrefix(url, 'files') }),
    retryPatch: () => void queryClient.invalidateQueries({ queryKey: sectionPrefix(url, 'patch') }),
    /** Moves the pin to the current head and reads the files and patches again from nothing. */
    loadNewCommits: () => {
      // A read cached while the tab held its pin may answer for the old head; drop it.
      queryClient.removeQueries({ queryKey: sectionPrefix(url, 'files') })
      queryClient.removeQueries({ queryKey: sectionPrefix(url, 'patch') })
      setReads(freshReads(url, headCommit))
    },
  }
}
