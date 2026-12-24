import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { readingFresh } from './change-request-refresh'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * A check re-run, as the window shows it (ADR 0108). GitHub lists a re-run's new run some seconds
 * after it took the request, so the read that follows the write can lack the check's row. The
 * shown detail reads the checks again about 5 s and 15 s after a re-run, past the Host's cache, and until a read lists
 * every re-run check by name, a read without one answers the rows shown before the write.
 */

/** When the shown detail reads the checks again after a re-run, in ms after its answer. */
const RERUN_READS_MS = [5_000, 15_000] as const
/** The longest the rows before a re-run stand in for a read that lacks them. */
const RERUN_HOLD_MS = 2 * 60_000

type ChecksOutcome = ChangeRequestOutcome<ChangeRequestChecks>

interface CheckRerun {
  /** When the host took the re-run, epoch milliseconds. */
  readonly at: number
  /** The re-run checks' names: a new run has a new id, not a new name. */
  readonly names: ReadonlySet<string>
  /** The checks shown when the re-run was asked, or null when none were. */
  readonly previous: ChecksOutcome | null
}

const reruns = new Map<string, CheckRerun>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Records a re-run the host took, with the checks shown before it. */
export function noteCheckRerun(url: string, checkIds: readonly string[], shown: unknown) {
  const previous = isChecksOutcome(shown) && shown.ok ? shown : null
  const ids = new Set(checkIds)
  const names = new Set(
    previous?.value.checks.flatMap((check) => (ids.has(check.id) ? [check.name] : [])) ?? [],
  )
  reruns.set(url, { at: Date.now(), names, previous })
  for (const listener of [...listeners]) listener()
}

function isChecksOutcome(value: unknown): value is ChecksOutcome {
  return typeof value === 'object' && value !== null && 'ok' in value
}

/**
 * What a checks read of `url` shows: the read, or the rows before a re-run while the read lacks a
 * re-run check. A read that lists them all, a failure, or one past the hold ends the hold.
 */
export function heldCheckRows(url: string, read: ChecksOutcome) {
  const rerun = reruns.get(url)
  const previous = rerun?.previous ?? null
  if (rerun === undefined || previous === null || rerun.names.size === 0) return read
  const listed = read.ok ? new Set(read.value.checks.map((check) => check.name)) : null
  const lacking = listed !== null && [...rerun.names].some((name) => !listed.has(name))
  if (lacking && Date.now() - rerun.at < RERUN_HOLD_MS) return previous
  reruns.set(url, { ...rerun, previous: null })
  return read
}

/**
 * While the calling detail shows `url`, reads its checks again about 5 s and 15 s after a re-run
 * of them. Unmounting it, or showing another request, cancels the reads; no timer runs otherwise.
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
          // The read after the write filled the Host's 10 s cache: this one reads past it.
          void readingFresh(url, () =>
            queryClient.refetchQueries({ queryKey, exact: true, type: 'active' }),
          )
        }, wait),
      )
    }
    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [url, at, queryClient])
}
