import { WagglePresetId } from '@shared/types/brand'
import type { WagglePreset } from '@shared/types/waggle'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import {
  useDeleteWagglePresetMutation,
  useSaveWagglePresetMutation,
  wagglePresetsQueryOptions,
} from '@/queries/waggle-presets'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { duplicatePair, newPair, pairCanBeSaved } from '../lib/waggle-pairs'
import { useAutosave } from './useAutosave'

const NO_PAIRS: readonly WagglePreset[] = []

/**
 * The Pairs of the Waggle Mode page, stored as Waggle presets (`waggle-presets:*`). An edit shows
 * at once from a draft of the selected Pair and is saved as it is made: a pause in typing, or any
 * other change, writes it back. There is no Save button.
 */
export function useWagglePairs() {
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const query = useQuery(wagglePresetsQueryOptions(projectPath))
  const saveMutation = useSaveWagglePresetMutation(projectPath)
  const deleteMutation = useDeleteWagglePresetMutation(projectPath)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<WagglePreset | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const stored = query.data ?? NO_PAIRS
  // The draft stands in for its stored Pair until the save that carries it has landed.
  const pairs = stored.map((pair) => (draft?.id === pair.id ? draft : pair))
  const selected = pairs.find((pair) => pair.id === selectedId) ?? pairs[0] ?? null

  async function saveDraft(pair: WagglePreset) {
    if (!pairCanBeSaved(pair)) return
    try {
      await saveMutation.mutateAsync(pair)
      setActionError(null)
      // A newer edit keeps its place: only the draft this save carried is let go.
      setDraft((current) => (current === pair ? null : current))
    } catch (error) {
      setActionError(ipcFailureMessage(error, 'Failed to save the pair.'))
    }
  }
  const autosave = useAutosave(saveDraft)

  /** Applies `update` to the selected custom Pair. A built-in Pair is read-only. */
  function edit(update: (pair: WagglePreset) => WagglePreset, options?: { immediate?: boolean }) {
    if (!selected || selected.isBuiltIn) return
    const next = update(selected)
    setDraft(next)
    autosave.schedule(next)
    if (options?.immediate) autosave.flush()
  }

  function select(id: string) {
    autosave.flush()
    setSelectedId(id)
  }

  async function create(input: WagglePreset, failure: string) {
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
    if (!selected || selected.isBuiltIn) return
    setActionError(null)
    autosave.cancel()
    setDraft(null)
    try {
      await deleteMutation.mutateAsync(WagglePresetId(selected.id))
      setSelectedId(null)
    } catch (error) {
      setActionError(ipcFailureMessage(error, 'Failed to delete the pair.'))
    }
  }

  const loadError = query.error
    ? ipcFailureMessage(query.error, 'Failed to load Waggle pairs.')
    : null

  return {
    pairs,
    selected,
    error: actionError ?? loadError,
    select,
    edit,
    createPair: () => create(newPair(), 'Failed to create the pair.'),
    duplicateSelected: () =>
      selected
        ? create(duplicatePair(selected), 'Failed to duplicate the pair.')
        : Promise.resolve(),
    deleteSelected: remove,
  }
}
