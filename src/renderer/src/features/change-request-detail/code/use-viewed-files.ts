import { useRef, useState } from 'react'
import { useChangeRequestViewedFiles } from '@/queries/change-request-page-sections'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { viewedMarks, viewedOf } from './viewed-marks'

/*
 * The Viewed marks the host keeps (story 42), with the person's changes shown at once. A change
 * holds until a read newer than its write answers; a refused or failed write rolls back and says
 * why beside its box. Only the last change of a file counts, so marking and unmarking quickly ends
 * where the person left it.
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

export function useViewedFiles(url: string, onHost: boolean) {
  const read = useChangeRequestViewedFiles(onHost ? url : null)
  const marks = viewedMarks(read.outcome)
  const { write } = useChangeRequestWrite(url)
  const [changes, setChanges] = useState<ReadonlyMap<string, ViewedChange>>(() => new Map())
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(() => new Map())
  const sequence = useRef(0)
  /** The last change of each file the person made. */
  const latest = useRef(new Map<string, number>())

  /** The person's change while it runs, and after it until a newer read shows the host's mark. */
  const changeOf = (path: string) => {
    const change = changes.get(path)
    if (change === undefined) return undefined
    const superseded = change.doneAt !== null && read.readAt > change.doneAt && !read.refreshing
    return superseded ? undefined : change
  }
  const viewed = (path: string) => {
    if (marks === null) return null
    return changeOf(path)?.viewed ?? viewedOf(marks, path)
  }

  const settle = (path: string, change: ViewedChange, done: boolean, message: string | null) => {
    if (latest.current.get(path) !== change.sequence) return
    setChanges((current) =>
      done ? new Map(current).set(path, { ...change, doneAt: Date.now() }) : without(current, path),
    )
    if (message !== null) setErrors((current) => new Map(current).set(path, message))
  }

  const toggle = (path: string, next: boolean) => {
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

  const paths = marks === null ? [] : new Set([...marks.byPath.keys(), ...changes.keys()])
  return {
    /** Whether the host keeps marks and they were read; the boxes show only then. */
    available: marks !== null,
    viewed,
    count: marks === null ? null : [...paths].filter((path) => viewed(path) === true).length,
    errorOf: (path: string) => errors.get(path) ?? null,
    toggle,
  }
}
