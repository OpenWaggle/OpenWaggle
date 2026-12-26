import type {
  ChangeRequestWrite,
  ChangeRequestWriteResult,
} from '@shared/types/change-request-write'
import { useRef, useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'

type WriteAction = ChangeRequestWrite['action']

/** The answer a write left, with the action that asked, so it shows beside that control. */
export interface DetailWriteAnswer {
  readonly action: WriteAction
  readonly result: ChangeRequestWriteResult
  /** The head the write was pinned to (merge, auto-merge), null for a write that names none. */
  readonly pin: string | null
}

function pinOf(write: ChangeRequestWrite) {
  return 'expectedHeadCommit' in write ? (write.expectedHeadCommit ?? null) : null
}

/**
 * The header's writes: `run(write)` applies one and keeps its answer. `running` names the action
 * in flight; a write asked while another runs does nothing, so a double click writes once.
 */
export function useDetailWrite(url: string) {
  const { write } = useChangeRequestWrite(url)
  const busy = useRef(false)
  const [running, setRunning] = useState<WriteAction | null>(null)
  const [answer, setAnswer] = useState<DetailWriteAnswer | null>(null)
  const run = async (next: ChangeRequestWrite) => {
    if (busy.current) return null
    busy.current = true
    setRunning(next.action)
    setAnswer(null)
    try {
      const result = await write(next)
      setAnswer({ action: next.action, result, pin: pinOf(next) })
      return result
    } finally {
      busy.current = false
      setRunning(null)
    }
  }
  return { run, running, answer, dismiss: () => setAnswer(null) }
}

export type DetailWrite = ReturnType<typeof useDetailWrite>
