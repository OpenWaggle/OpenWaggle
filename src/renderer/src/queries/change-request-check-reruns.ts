import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestCheck, ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { readingFresh } from './change-request-refresh'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * A check re-run, as the window shows it (ADR 0108). GitHub lists a re-run's new run some seconds
 * after it took the request; until then a read lacks the check, or still lists its old run. Every
 * reader of the request's checks (the page's detail, the inspector) reads them again about 5 s and
 * 15 s after a re-run, past the Host's cache. Until a read lists a new run of each re-run check,
 * that check's row is held as waiting, for 2 minutes at most.
 */

/** When a reader of the checks reads them again after a re-run, in ms after its answer. */
const LAST_RERUN_READ_MS = 15_000
const RERUN_READS_MS = [5_000, LAST_RERUN_READ_MS] as const
/** The longest a re-run check's row is held. */
const RERUN_HOLD_MS = 2 * 60_000
/** What a held row says while its new run is not listed. */
const RERUNNING_NOTE = 'Re-running…'

type ChecksOutcome = ChangeRequestOutcome<ChangeRequestChecks>

interface CheckRerun {
  /** When the host took the re-run, epoch milliseconds. */
  readonly at: number
  /** The head the re-run checks ran on; a read of another head ends the hold. */
  readonly headCommit: string | null
  /** Every check id shown when the re-run was asked: a new run has an id that is not one. */
  readonly shownIds: ReadonlySet<string>
  /** The re-run checks' rows as shown then, empty once the hold ended. */
  readonly held: readonly ChangeRequestCheck[]
  /** The last read that answered while rows were held: what the checks are once the hold ends. */
  readonly read: ChecksOutcome | null
  /** The timed reads one reader made, so a second reader of the request does not repeat them. */
  readonly readsMade: Set<number>
}

const reruns = new Map<string, CheckRerun>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Records a re-run the host took, with the checks shown before it. A re-run while an earlier one
 * of the same head still holds rows joins it: those rows stay held, and the 2 minutes and the
 * timed reads count from this one.
 */
export function noteCheckRerun(url: string, checkIds: readonly string[], shown: unknown) {
  const previous = isChecksOutcome(shown) && shown.ok ? shown.value : null
  const headCommit = previous?.headCommit ?? null
  const ids = new Set(checkIds)
  const live = liveRerun(url, headCommit)
  const held = live?.held ?? []
  const added = previous?.checks.filter((check) => ids.has(check.id)) ?? []
  reruns.set(url, {
    at: Date.now(),
    headCommit,
    shownIds: new Set([...(live?.shownIds ?? []), ...(previous?.checks ?? []).map(idOf)]),
    held: [...held, ...added.filter((check) => !held.some((row) => row.id === check.id))],
    read: null,
    readsMade: new Set(),
  })
  notify()
}

/** `url`'s re-run, while it holds rows of `headCommit` within its 2 minutes. */
function liveRerun(url: string, headCommit: string | null) {
  const rerun = reruns.get(url)
  const live =
    rerun !== undefined &&
    rerun.held.length > 0 &&
    rerun.headCommit === headCommit &&
    Date.now() - rerun.at < RERUN_HOLD_MS
  return live ? rerun : null
}

function idOf(check: ChangeRequestCheck) {
  return check.id
}

function notify() {
  for (const listener of [...listeners]) listener()
}

function isChecksOutcome(value: unknown): value is ChecksOutcome {
  return typeof value === 'object' && value !== null && 'ok' in value
}

/**
 * The held rows whose new run `checks` does not list yet. A name settles when the read lists as
 * many checks of that name with an id not shown before the re-run as were re-run: a sibling of
 * the same name, or the old run still listed, keeps the row held.
 */
function unsettled(rerun: CheckRerun, checks: readonly ChangeRequestCheck[]) {
  const count = (rows: readonly ChangeRequestCheck[], name: string) =>
    rows.filter((row) => row.name === name).length
  const newRuns = checks.filter((check) => !rerun.shownIds.has(check.id))
  return rerun.held.filter((row) => count(newRuns, row.name) < count(rerun.held, row.name))
}

/** A held row as it reads while its new run is not listed: running, with none of the old result. */
function waiting(row: ChangeRequestCheck) {
  const held: ChangeRequestCheck = {
    id: row.id,
    name: row.name,
    status: 'pending',
    url: null,
    description: RERUNNING_NOTE,
    heldForRerun: true,
    ...(row.required === undefined ? {} : { required: row.required }),
  }
  return held
}

/** `value` with the `waiting` rows in place of their old runs, or after the read's rows. */
function mergeHeld(value: ChangeRequestChecks, held: readonly ChangeRequestCheck[]) {
  const heldById = new Map(held.map((row) => [row.id, waiting(row)]))
  const listed = new Set(value.checks.map((check) => check.id))
  const checks = [
    ...value.checks.map((check) => heldById.get(check.id) ?? check),
    ...held.filter((row) => !listed.has(row.id)).map(waiting),
  ]
  const failing = checks.some((check) => check.status === 'failed' || check.status === 'cancelled')
  const merged: ChangeRequestChecks = { ...value, state: failing ? 'failing' : 'pending', checks }
  return merged
}

/**
 * What a checks read of `url` shows: the read, with each re-run check whose new run it does not
 * list held as waiting. A failed read answers as itself and keeps the hold; a read of another
 * head, the last re-run check settling, or the end of the 2 minutes ends it.
 */
export function heldCheckRows(url: string, read: ChecksOutcome) {
  const rerun = reruns.get(url)
  if (rerun === undefined) return read
  if (rerun.held.length === 0) endRerun(url, rerun)
  if (rerun.held.length === 0 || !read.ok) return read
  const pending =
    Date.now() - rerun.at < RERUN_HOLD_MS && read.value.headCommit === rerun.headCommit
      ? unsettled(rerun, read.value.checks)
      : []
  if (pending.length === 0) {
    endRerun(url, rerun)
    return read
  }
  // A name this read settled is held no more: a later re-run that joins this one takes its new
  // run as shown before, and would otherwise hold the old run beside it.
  reruns.set(url, { ...rerun, held: pending, read })
  const outcome: ChecksOutcome = { ok: true, value: mergeHeld(read.value, pending) }
  return outcome
}

/**
 * Ends the hold of `url`'s re-run once its 2 minutes are over. The shown checks become the last
 * read's, which keeps the time it was read. With no such read (a re-run joined since, and no read
 * answered after it), the checks are read once, past the Host's cache: the rows as shown before
 * the re-runs could be older than what the host lists now.
 */
function endHold(queryClient: QueryClient, url: string) {
  const rerun = reruns.get(url)
  if (rerun === undefined) return
  endRerun(url, rerun)
  if (rerun.held.length === 0) return
  const queryKey = changeRequestQueryKeys.changeRequestChecks(url)
  const shown = queryClient.getQueryState<ChecksOutcome>(queryKey)
  const held = shown?.data?.ok === true && shown.data.value.checks.some(isHeld)
  if (!held) return
  if (rerun.read === null) {
    void readingFresh(url, () =>
      queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }),
    )
    return
  }
  queryClient.setQueryData(queryKey, rerun.read, { updatedAt: shown.dataUpdatedAt })
}

/**
 * Ends `url`'s hold. The entry is dropped once its last timed read is made; until then it stays,
 * with nothing held, so the timed reads keep their time.
 */
function endRerun(url: string, rerun: CheckRerun) {
  if (Date.now() - rerun.at < LAST_RERUN_READ_MS) {
    reruns.set(url, { ...rerun, held: [], read: null })
    return
  }
  reruns.delete(url)
  notify()
}

function isHeld(check: ChangeRequestCheck) {
  return check.heldForRerun === true
}

/**
 * While the caller shows `url`'s checks, reads them again about 5 s and 15 s after a re-run of
 * them, and ends the hold at its 2 minutes. Two readers of one request read once. Unmounting the
 * last reader, or showing another request, cancels the reads; no timer runs otherwise.
 */
export function useCheckRerunReads(url: string | null) {
  const queryClient = useQueryClient()
  const at = useSyncExternalStore(subscribe, () =>
    url === null ? null : (reruns.get(url)?.at ?? null),
  )
  useEffect(() => {
    if (url === null || at === null) return
    const queryKey = changeRequestQueryKeys.changeRequestChecks(url)
    const timers: ReturnType<typeof setTimeout>[] = []
    for (const after of RERUN_READS_MS) {
      const wait = at + after - Date.now()
      if (wait <= 0) continue
      timers.push(
        setTimeout(() => {
          const rerun = reruns.get(url)
          if (rerun?.at !== at || rerun.readsMade.has(after)) return
          rerun.readsMade.add(after)
          // The read after the write filled the Host's 10 s cache: this one reads past it.
          void readingFresh(url, () =>
            queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }),
          )
        }, wait),
      )
    }
    timers.push(
      setTimeout(() => endHold(queryClient, url), Math.max(0, at + RERUN_HOLD_MS - Date.now())),
    )
    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [url, at, queryClient])
}
