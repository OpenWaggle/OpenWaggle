import type { MemoryNotesCopyReport } from '@shared/types/memory-notes-page'
import type { MemoryProviderView } from '@shared/types/memory-providers'
import { useState } from 'react'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { useCopyMemoryNotes, useMemoryProviderNotesCount } from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

/** Where a copy stands: choosing the two providers, copying, or its report. */
export type NotesCopy =
  | { readonly step: 'choose' }
  | { readonly step: 'copying' }
  | {
      readonly step: 'copied'
      readonly from: MemoryProviderView
      readonly to: MemoryProviderView
      readonly report: MemoryNotesCopyReport
    }

const CHOOSE: NotesCopy = { step: 'choose' }

/** The first provider that is not `other`. */
function otherThan(providers: readonly MemoryProviderView[], other: string) {
  return providers.find((provider) => provider.key !== other) ?? null
}

/**
 * Copying Personal notes between two providers (#622 decisions 5 and 24, ADR 0097): pick where
 * from and where into, see how many notes the copy takes, copy, then read the report. Into starts
 * at where new notes are saved. The originals are never changed.
 */
export function useNotesCopy(providers: readonly MemoryProviderView[], destination: string) {
  const [toKey, setToKey] = useState(
    () => (providers.find((provider) => provider.key === destination) ?? providers[0])?.key ?? '',
  )
  const [fromKey, setFromKey] = useState(() => otherThan(providers, toKey)?.key ?? '')
  const [state, setState] = useState<NotesCopy>(CHOOSE)
  const [error, setError] = useState<string | null>(null)
  const copyNotes = useCopyMemoryNotes()
  const from = providers.find((provider) => provider.key === fromKey) ?? null
  const to = providers.find((provider) => provider.key === toKey) ?? null
  const count = useMemoryProviderNotesCount(from?.key ?? null)

  async function copy(source: MemoryProviderView, target: MemoryProviderView) {
    setError(null)
    setState({ step: 'copying' })
    try {
      const report = await copyNotes({ from: source.key, to: target.key })
      setState({ step: 'copied', from: source, to: target, report })
    } catch (cause) {
      logger.warn('Notes could not be copied between providers', { error: String(cause) })
      setError(ipcFailureMessage(cause, 'The notes could not be copied. Nothing changed.'))
      setState(CHOOSE)
    }
  }

  return {
    state,
    error,
    from,
    to,
    count,
    chooseFrom: (key: string) => {
      setFromKey(key)
      // The two sides are never the same provider.
      if (key === toKey) setToKey(otherThan(providers, key)?.key ?? '')
    },
    chooseTo: (key: string) => {
      setToKey(key)
      if (key === fromKey) setFromKey(otherThan(providers, key)?.key ?? '')
    },
    copy: () => {
      if (from === null || to === null || state.step !== 'choose') return
      void copy(from, to)
    },
  }
}

export type NotesCopyControls = ReturnType<typeof useNotesCopy>
