import type { Lineup, LineupInput } from '@shared/types/parallel-waggle'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import {
  lineupsQueryOptions,
  useDeleteLineupMutation,
  useSaveLineupMutation,
} from '@/queries/parallel-waggle'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { duplicateLineupInput, lineupCanBeSaved, lineupInput } from '../lib/lineups'
import { useAutosave } from './useAutosave'

const NO_LINEUPS: readonly Lineup[] = []

/**
 * The Lineups of the Waggle Mode page (`parallel-waggle:*-lineup`). Like the Pairs, an edit shows
 * at once from a draft and is saved as it is made. A Lineup holds at least one model, so a new
 * one starts with the model the caller picks.
 */
export function useLineups() {
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const query = useQuery(lineupsQueryOptions(projectPath))
  const saveMutation = useSaveLineupMutation(projectPath)
  const deleteMutation = useDeleteLineupMutation(projectPath)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Lineup | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const stored = query.data ?? NO_LINEUPS
  const lineups = stored.map((lineup) => (draft?.id === lineup.id ? draft : lineup))
  const selected = lineups.find((lineup) => lineup.id === selectedId) ?? lineups[0] ?? null

  async function saveDraft(lineup: Lineup) {
    if (!lineupCanBeSaved(lineup)) return
    try {
      await saveMutation.mutateAsync(lineupInput(lineup))
      setActionError(null)
      setDraft((current) => (current === lineup ? null : current))
    } catch (error) {
      setActionError(ipcFailureMessage(error, 'Failed to save the lineup.'))
    }
  }
  const autosave = useAutosave(saveDraft)

  function edit(update: (lineup: Lineup) => Lineup, options?: { immediate?: boolean }) {
    if (!selected) return
    const next = update(selected)
    setDraft(next)
    autosave.schedule(next)
    if (options?.immediate) autosave.flush()
  }

  function select(id: string) {
    autosave.flush()
    setSelectedId(id)
  }

  async function create(input: LineupInput, failure: string) {
    setActionError(null)
    autosave.flush()
    try {
      const saved = await saveMutation.mutateAsync(input)
      setSelectedId(saved.id)
    } catch (error) {
      setActionError(ipcFailureMessage(error, failure))
    }
  }

  async function remove() {
    if (!selected) return
    setActionError(null)
    autosave.cancel()
    setDraft(null)
    try {
      await deleteMutation.mutateAsync(selected.id)
      setSelectedId(null)
    } catch (error) {
      setActionError(ipcFailureMessage(error, 'Failed to delete the lineup.'))
    }
  }

  const loadError = query.error ? ipcFailureMessage(query.error, 'Failed to load lineups.') : null

  return {
    lineups,
    selected,
    error: actionError ?? loadError,
    select,
    edit,
    createLineup: (input: LineupInput) => create(input, 'Failed to create the lineup.'),
    duplicateSelected: () =>
      selected
        ? create(duplicateLineupInput(selected), 'Failed to duplicate the lineup.')
        : Promise.resolve(),
    deleteSelected: remove,
  }
}
