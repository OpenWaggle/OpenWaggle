import { NOTE_DETAILS_MAX_LENGTH, NOTE_TEXT_MAX_LENGTH } from '@shared/constants/memory'
import type {
  MemoryImportDraft,
  MemoryImportPreviewRequest,
  MemoryNotesImportReport,
} from '@shared/types/memory-note-import'
import { useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  useMemoryImportSources,
  useMemoryProviders,
  useRefreshMemoryNotes,
} from './use-memory-notes'

const logger = createRendererLogger('settings/memory')

/** One draft in the review: ticked to import, as the person edited it. */
export interface ReviewDraft extends MemoryImportDraft {
  readonly key: number
  readonly ticked: boolean
}

/** Where an import stands (#622 slice 16). */
export type MemoryImport =
  | { readonly step: 'sources' }
  | { readonly step: 'reading' }
  | { readonly step: 'review'; readonly origin: string; readonly drafts: readonly ReviewDraft[] }
  | { readonly step: 'importing'; readonly origin: string; readonly drafts: readonly ReviewDraft[] }
  | { readonly step: 'done'; readonly origin: string; readonly report: MemoryNotesImportReport }

const SOURCES: MemoryImport = { step: 'sources' }

/** The provider new notes are saved to, which imported notes go to as well (ADR 0097). */
function useDestinationName() {
  const providers = useMemoryProviders()
  const page = providers.data
  const destination = page?.providers.find((provider) => provider.key === page.saveDestination)
  return destination?.name ?? null
}

/** A draft starts ticked unless Personal notes already hold it or it cannot be a note. */
function reviewDraft(draft: MemoryImportDraft, key: number) {
  const review: ReviewDraft = {
    ...draft,
    key,
    ticked: draft.alreadyThere !== true && draft.refused === undefined,
  }
  return review
}

/** The draft as the person edited it; a changed text is no longer known to be there already. */
function editedDraft(
  draft: ReviewDraft,
  edit: { readonly text: string; readonly details: string },
) {
  const { alreadyThere: _alreadyThere, details: _details, ...rest } = draft
  const details = edit.details.trim()
  const textChanged = edit.text.trim() !== draft.text
  const edited: ReviewDraft = {
    ...rest,
    text: edit.text.trim(),
    ...(details ? { details } : {}),
    ...(draft.alreadyThere && !textChanged ? { alreadyThere: true } : {}),
  }
  return edited
}

/**
 * Importing notes from other tools: pick a file the Host found or choose one, review its drafts
 * (tick, untick, edit), then import the ticked ones. Nothing is saved before **Import**.
 */
export function useMemoryImport() {
  const [state, setState] = useState<MemoryImport>(SOURCES)
  const [error, setError] = useState<string | null>(null)
  const refreshNotes = useRefreshMemoryNotes()
  const sources = useMemoryImportSources()
  const destination = useDestinationName()

  function fail(message: string) {
    return (cause: unknown) => {
      logger.warn(message, { error: String(cause) })
      setError(ipcFailureMessage(cause, message))
      setState(SOURCES)
    }
  }

  async function review(request: MemoryImportPreviewRequest) {
    setError(null)
    setState({ step: 'reading' })
    const preview = await api.previewMemoryImport(request)
    if (preview.kind === 'unavailable') {
      setError(preview.reason)
      setState(SOURCES)
      return
    }
    setState({ step: 'review', origin: preview.origin, drafts: preview.drafts.map(reviewDraft) })
  }

  async function chooseFile() {
    setError(null)
    const file = await api.chooseMemoryImportFile()
    if (file !== null) await review({ kind: 'chosen', ...file })
  }

  function changeDrafts(change: (draft: ReviewDraft) => ReviewDraft) {
    setState((current) =>
      current.step === 'review' ? { ...current, drafts: current.drafts.map(change) } : current,
    )
  }

  async function importTicked(origin: string, drafts: readonly ReviewDraft[]) {
    setState({ step: 'importing', origin, drafts })
    const notes = drafts
      .filter((draft) => draft.ticked)
      .map((draft) => ({
        text: draft.text,
        ...(draft.details === undefined ? {} : { details: draft.details }),
      }))
    const report = await api.importMemoryNotes({ origin, notes })
    setState({ step: 'done', origin, report })
    await refreshNotes()
  }

  return {
    state,
    error,
    limits: NOTE_LENGTH_LIMITS,
    sources,
    destination,
    reviewFound: (path: string) => {
      void review({ kind: 'found', path }).catch(fail('The file could not be read.'))
    },
    chooseFile: () => {
      void chooseFile().catch(fail('The file could not be read.'))
    },
    toggle: (key: number) =>
      changeDrafts((draft) => (draft.key === key ? { ...draft, ticked: !draft.ticked } : draft)),
    edit: (key: number, edit: { readonly text: string; readonly details: string }) =>
      changeDrafts((draft) => (draft.key === key ? editedDraft(draft, edit) : draft)),
    back: () => {
      setError(null)
      setState(SOURCES)
    },
    importNotes: () => {
      if (state.step !== 'review') return
      void importTicked(state.origin, state.drafts).catch(fail('The notes could not be imported.'))
    },
  }
}

/** A note's one line and its details are kept within Memory's limits (#622 decision 16). */
export interface NoteLengthLimits {
  readonly text: number
  readonly details: number
}

// The limits reach the import dialog from here, in the page's chunk: imported in the dialog's own
// chunk, the shared Memory constants would split into one more chunk the chat surface loads.
const NOTE_LENGTH_LIMITS: NoteLengthLimits = {
  text: NOTE_TEXT_MAX_LENGTH,
  details: NOTE_DETAILS_MAX_LENGTH,
}

export type MemoryImportControls = ReturnType<typeof useMemoryImport>
