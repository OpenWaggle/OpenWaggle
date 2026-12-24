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
 * the new head on "Load new commits". Where the host reads at a commit (`diffAtCommit`), every
 * read names the pin, so a file not read before the head moved still reads as it was at the pin.
 */

interface PinnedReads {
  readonly url: string
  /** The head the tab shows: the first known one, moved only by "Load new commits". */
  readonly pin: string | null
  readonly pages: readonly ChangeRequestDiffFiles[]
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
  const reads: PinnedReads = { url, pin, pages: [], wanted: 1, patches: new Map() }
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
  /** The pin every read names, where the host reads at a commit. */
  const at = atCommit && reads.pin !== null ? reads.pin : undefined
  /** Reads wait for "Load new commits": the head moved and the host reads only the current one. */
  const blocked = moved && at === undefined
  return { reads, setReads, moved, at, blocked }
}

type PinnedStateApi = ReturnType<typeof usePinnedState>

/** The pages of files at the pin: the first, then each one the person asked for. */
function usePinnedPages(url: string, { reads, setReads, at, blocked }: PinnedStateApi) {
  const lastPage = reads.pages.at(-1)
  const cursor = lastPage?.nextCursor ?? null
  const wantsPage =
    !blocked && reads.pages.length < reads.wanted && (lastPage === undefined || cursor !== null)
  const filesRead = useChangeRequestFiles(wantsPage ? url : null, cursor, at)
  const outcome = filesRead.outcome
  if (wantsPage && outcome?.ok === true && !filesRead.refreshing) {
    const count = reads.pages.length
    setReads((current) =>
      current.pages.length === count
        ? { ...current, pages: [...current.pages, outcome.value] }
        : current,
    )
  }
  let pageState: CodeReadState = wantsPage ? readState(filesRead) : IDLE
  if (blocked && reads.pages.length === 0) pageState = NEEDS_NEW_COMMITS
  return { pageState, hasMore: cursor !== null }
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
  const { pageState, hasMore } = usePinnedPages(url, pinned)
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
