import type { ChangeRequestFilePatch } from '@shared/types/change-request-hosted'
import { useRef, useState } from 'react'
import {
  hashPatch,
  localViewedStatus,
  useLocalViewedFilesStore,
  viewedEntryKey,
} from '@/features/diff-panel/components'
import { useChangeRequestViewedFiles } from '@/queries/change-request-page-sections'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { viewedMarks, viewedOf } from './viewed-marks'

/*
 * Viewed marks for a Change request's Code tab: synced with the host where `onHost` is true, and
 * persisted locally keyed by patch content fingerprint where the host lacks `viewedFilesOnHost`
 * (auto-clearing and flagging `changed` if the patch changes).
 */

interface ViewedChange {
  readonly viewed: boolean
  /** Which change of this file it is; a later one replaces it. */
  readonly sequence: number
  /** When the host took it, in epoch milliseconds; null while the write runs. */
  readonly doneAt: number | null
}

function without<V>(map: ReadonlyMap<string, V>, key: string) {
  if (!map.has(key)) return map
  const next = new Map(map)
  next.delete(key)
  return next
}

export function useViewedFiles(
  url: string,
  onHost: boolean,
  patches?: ReadonlyMap<string, ChangeRequestFilePatch>,
) {
  const read = useChangeRequestViewedFiles(onHost ? url : null)
  const marks = viewedMarks(read.outcome)
  const { write } = useChangeRequestWrite(url)
  const localEntries = useLocalViewedFilesStore((state) => state.entries)
  const setLocalViewed = useLocalViewedFilesStore((state) => state.setViewed)
  const [changes, setChanges] = useState<ReadonlyMap<string, ViewedChange>>(() => new Map())
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(() => new Map())
  const sequence = useRef(0)
  /** The last change of each file the person made. */
  const latest = useRef(new Map<string, number>())

  const patchHashOf = (path: string) => {
    const patch = patches?.get(path)
    return patch ? hashPatch(patch.patch) : ''
  }

  /** The person's change while it runs, and after it until a newer read shows the host's mark. */
  const changeOf = (path: string) => {
    const change = changes.get(path)
    if (change === undefined) return undefined
    const superseded = change.doneAt !== null && read.readAt > change.doneAt && !read.refreshing
    return superseded ? undefined : change
  }

  const viewed = (path: string) => {
    if (!onHost) {
      const entry = localEntries[viewedEntryKey(url, path)]
      return localViewedStatus(entry, patchHashOf(path)) === 'viewed'
    }
    if (marks === null) return null
    return changeOf(path)?.viewed ?? viewedOf(marks, path)
  }

  const statusOf = (path: string) => {
    if (!onHost) {
      return localViewedStatus(localEntries[viewedEntryKey(url, path)], patchHashOf(path))
    }
    return viewed(path) === true ? ('viewed' as const) : ('unviewed' as const)
  }

  const settle = (path: string, change: ViewedChange, done: boolean, message: string | null) => {
    if (latest.current.get(path) !== change.sequence) return
    setChanges((current) =>
      done ? new Map(current).set(path, { ...change, doneAt: Date.now() }) : without(current, path),
    )
    if (message !== null) setErrors((current) => new Map(current).set(path, message))
  }

  const toggle = (path: string, next: boolean) => {
    if (!onHost) {
      setLocalViewed(url, path, patchHashOf(path), next)
      return
    }
    sequence.current += 1
    const change: ViewedChange = { viewed: next, sequence: sequence.current, doneAt: null }
    latest.current.set(path, change.sequence)
    setChanges((current) => new Map(current).set(path, change))
    setErrors((current) => without(current, path))
    void write({ action: 'set-viewed-files', files: [{ path, viewed: next }] }).then((result) => {
      const done = result.status === 'done'
      const quiet = done || result.status === 'cancelled'
      settle(path, change, done, quiet ? null : result.message)
    })
  }

  const localPrefix = `${url}::`
  const localCount = Object.entries(localEntries).filter(([key, entry]) => {
    if (!key.startsWith(localPrefix)) return false
    const path = key.slice(localPrefix.length)
    return entry.patchHash === patchHashOf(path)
  }).length

  const paths = marks === null ? [] : new Set([...marks.byPath.keys(), ...changes.keys()])
  return {
    /** Available whenever host marks loaded, or locally when the host lacks viewedFilesOnHost. */
    available: !onHost || marks !== null,
    viewed,
    statusOf,
    count: !onHost
      ? localCount
      : marks === null
        ? null
        : [...paths].filter((path) => viewed(path) === true).length,
    errorOf: (path: string) => errors.get(path) ?? null,
    toggle,
  }
}
