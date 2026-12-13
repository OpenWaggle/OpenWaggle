import type { ActionManagementScope } from '@shared/types/action-management'
import { type ActionRun, isActiveActionRun } from '@shared/types/action-runs'
import { useEffect, useState } from 'react'
import { retryFailedRead } from '@/queries/failed-read-retry'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

const OUTPUT_REFRESH_MS = 750
const RETAINED_OUTPUT_CHARACTERS = 128 * 1_024

/** The wait after `failures` failed reads in a row: a failed panel read's, never under 0.75 s. */
function failedReadWait(error: unknown, failures: number) {
  const failure = error instanceof Error ? error : new Error(String(error))
  const state = { status: 'error' as const, error: failure, errorUpdateCount: failures }
  return retryFailedRead({ state }, OUTPUT_REFRESH_MS) || OUTPUT_REFRESH_MS
}

/** The reason without Electron's transport prefix and error name. */
function failureText(error: unknown) {
  return error instanceof Error ? ipcErrorMessage(error) : 'Connection interrupted.'
}

export function useActionOutput(scope: ActionManagementScope, runId: string) {
  const [state, setState] = useState<{
    readonly run: ActionRun | null
    readonly output: string
    readonly truncated: boolean
    readonly error: string | null
  }>({ run: null, output: '', truncated: false, error: null })
  const { projectPath, sessionId } = scope
  useEffect(() => {
    let disposed = false
    let offset = 0
    let output = ''
    let truncated = false
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let inFlight = false
    // A Host resync arrived during a read: the next read follows it at once.
    let readNow = false
    const scheduleNext = (milliseconds: number) => {
      const delay = readNow ? 0 : milliseconds
      readNow = false
      timer = setTimeout(() => {
        timer = undefined
        void poll()
      }, delay)
    }
    const poll = async () => {
      inFlight = true
      let hasMore = false
      let shouldPoll = true
      let wait = OUTPUT_REFRESH_MS
      try {
        const result = await api.manageProjectActions({
          scope: { projectPath, ...(sessionId ? { sessionId } : {}) },
          operation: { type: 'output', runId, afterOffset: offset },
        })
        if (disposed) return
        if (result.type !== 'output') throw new Error('Unexpected action output response.')
        const page = result.output
        if (page.startOffset > offset && output) {
          output += '\n[Output gap: older retained output was trimmed.]\n'
        }
        if (page.endOffset < offset) output = ''
        output = (output + page.output).slice(-RETAINED_OUTPUT_CHARACTERS)
        truncated ||= page.truncated || output.length === RETAINED_OUTPUT_CHARACTERS
        offset = page.endOffset
        hasMore = page.hasMore
        shouldPoll = hasMore || isActiveActionRun(page.run)
        failures = 0
        setState({ run: page.run, output, truncated, error: null })
      } catch (error) {
        if (disposed) return
        failures += 1
        wait = failedReadWait(error, failures)
        setState((previous) => ({ ...previous, error: failureText(error) }))
      }
      inFlight = false
      if (!disposed && shouldPoll) scheduleNext(hasMore ? 0 : wait)
    }
    // The Host is back (or restarted): read at once instead of waiting out the backoff. A view
    // whose run ended has no timer and reads nothing more.
    const unsubscribeResync = api.onSessionHostResyncRequired(() => {
      failures = 0
      if (inFlight) {
        readNow = true
        return
      }
      if (timer === undefined) return
      clearTimeout(timer)
      scheduleNext(0)
    })
    void poll()
    return () => {
      disposed = true
      clearTimeout(timer)
      unsubscribeResync()
    }
  }, [projectPath, sessionId, runId])
  return state
}
