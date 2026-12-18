import type { MemoryProviderChoice } from '@shared/types/memory'
import type { MemoryNotesCopyReport } from '@shared/types/memory-notes-page'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { useRefreshMemoryNotes } from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

/** Where a switch of provider stands (#622 decision 5). */
export type ProviderSwitch =
  | { readonly step: 'idle' }
  /** Counting the notes the provider in use holds. */
  | {
      readonly step: 'counting'
      readonly from: MemoryProviderChoice
      readonly to: MemoryProviderChoice
    }
  /** "Copy your N notes into …?"; `notes` is null when they cannot be read now. */
  | {
      readonly step: 'asking'
      readonly from: MemoryProviderChoice
      readonly to: MemoryProviderChoice
      readonly notes: number | null
      readonly unreadable?: string
    }
  | {
      readonly step: 'copying'
      readonly from: MemoryProviderChoice
      readonly to: MemoryProviderChoice
      readonly notes: number
    }
  /** The copy's report, and whether the switch was saved after it. */
  | {
      readonly step: 'copied'
      readonly from: MemoryProviderChoice
      readonly to: MemoryProviderChoice
      readonly report: MemoryNotesCopyReport
      readonly outcome: CopyOutcome
    }

/**
 * After a copy: `switched`; `nothing-copied`, so the old provider stays; or `not-saved`, when the
 * notes were copied but saving the switch failed, with why.
 */
export type CopyOutcome =
  | { readonly kind: 'switched' }
  | { readonly kind: 'nothing-copied' }
  | { readonly kind: 'not-saved'; readonly reason: string }

const IDLE: ProviderSwitch = { step: 'idle' }

/**
 * Switching where notes are kept: count the notes in use, ask Copy or Start empty (Cancel keeps
 * the provider), copy them through the Session Host, then save the choice. With no notes to copy
 * it switches at once. A copy that saved nothing because every note failed keeps the old provider,
 * so no note is left behind by accident.
 */
export function useProviderSwitch() {
  const current = usePreferencesStore((state) => state.settings.memoryProvider)
  const setProvider = usePreferencesStore((state) => state.setMemoryProvider)
  const refreshNotes = useRefreshMemoryNotes()
  const [state, setState] = useState<ProviderSwitch>(IDLE)
  const [error, setError] = useState<string | null>(null)

  function fail(message: string) {
    return (cause: unknown) => {
      logger.warn(message, { error: String(cause) })
      setError(ipcFailureMessage(cause, message))
      setState(IDLE)
    }
  }

  async function switchTo(to: MemoryProviderChoice) {
    await setProvider(to)
    await refreshNotes()
  }

  async function ask(to: MemoryProviderChoice) {
    const from = current
    setState({ step: 'counting', from, to })
    const count = await api.getMemoryProviderNotesCount(from)
    if (count.kind === 'counted' && count.notes === 0) {
      await switchTo(to)
      setState(IDLE)
      return
    }
    setState(
      count.kind === 'counted'
        ? { step: 'asking', from, to, notes: count.notes }
        : { step: 'asking', from, to, notes: null, unreadable: count.reason },
    )
  }

  async function copy(from: MemoryProviderChoice, to: MemoryProviderChoice, notes: number) {
    setState({ step: 'copying', from, to, notes })
    const report = await api.copyMemoryNotes({ from, to })
    const nothingCopied =
      report.copied === 0 &&
      report.skipped === 0 &&
      (report.failed.length > 0 || report.unread.length > 0)
    const outcome: CopyOutcome = nothingCopied
      ? { kind: 'nothing-copied' }
      : await switchTo(to).then(
          () => ({ kind: 'switched' }) as const,
          (cause: unknown) => {
            logger.warn('The provider could not be switched after a copy', { error: String(cause) })
            const reason = ipcFailureMessage(cause, 'The settings could not be saved.')
            return { kind: 'not-saved', reason } as const
          },
        )
    setState({ step: 'copied', from, to, report, outcome })
  }

  return {
    current,
    state,
    error,
    /** The user picked `to`; asks before switching, unless there is nothing to copy. */
    choose: (to: MemoryProviderChoice) => {
      setError(null)
      if (to === current || state.step !== 'idle') return
      void ask(to).catch(fail('The notes could not be counted. Nothing changed.'))
    },
    copy: () => {
      if (state.step !== 'asking' || state.notes === null) return
      void copy(state.from, state.to, state.notes).catch(
        fail('The notes could not be copied. Nothing changed.'),
      )
    },
    startEmpty: () => {
      if (state.step !== 'asking') return
      void switchTo(state.to)
        .then(() => setState(IDLE))
        .catch(fail('Where notes are kept could not be changed. Try again.'))
    },
    close: () => setState(IDLE),
  }
}
