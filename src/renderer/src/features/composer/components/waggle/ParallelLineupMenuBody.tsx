import type { Lineup } from '@shared/types/parallel-waggle'
import { Check, X } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'
import type { LineupMenuPeers } from './parallel-lineup-menu-peers'

/*
 * The body of the Lineups menu: its items and the Save as lineup form. It loads on its own when
 * the Parallel Waggle band first shows, long before a press opens it, so the chat surface carries
 * only the trigger. What it needs of the composer, which the chat surface holds, comes in as peers:
 * a module it imported itself would leave the chat surface's chunks for one of its own.
 */

const ICON_CLASS = 'size-3.5 shrink-0 text-text-tertiary'
const EMPTY_LINEUPS: readonly Lineup[] = []

/** The open menu: its items, or the form that names a new Lineup. */
export function ParallelLineupMenuBody({
  draft,
  saving,
  onSave,
  onClose,
  onCancel,
  peers,
}: {
  readonly draft: ParallelWaggleDraft
  /** The Save as lineup form is showing in place of the items. */
  readonly saving: boolean
  readonly onSave: () => void
  readonly onClose: () => void
  readonly onCancel: () => void
  readonly peers: LineupMenuPeers
}) {
  return saving ? (
    <SaveLineupForm draft={draft} onDone={onClose} onCancel={onCancel} peers={peers} />
  ) : (
    <LineupMenuItems draft={draft} onSave={onSave} onClose={onClose} peers={peers} />
  )
}

function LineupMenuItems({
  draft,
  onSave,
  onClose,
  peers,
}: {
  readonly draft: ParallelWaggleDraft
  readonly onSave: () => void
  readonly onClose: () => void
  readonly peers: LineupMenuPeers
}) {
  const { classes, draftEdits, Icons } = peers
  const itemClass = cn(classes.denseMenuItem, 'min-h-8 py-1 text-xs')
  const projectPath = peers.useComposerProjectPath()
  const navigate = peers.useNavigate()
  const edit = peers.useParallelWaggleEdits()
  const providerModels = peers.useProviderModels()
  const query = peers.useLineups(projectPath)
  const saveMutation = peers.useSaveLineupMutation(projectPath)
  const [error, setError] = useState<string | null>(null)
  const lineups = query.data ?? EMPTY_LINEUPS
  const edited = draftEdits.lineupWasEdited(draft)

  async function update() {
    if (!draft.lineup) return
    try {
      const saved = await saveMutation.mutateAsync({
        id: draft.lineup.id,
        name: draft.lineup.name,
        models: draftEdits.lineupModelsOf(draft),
      })
      edit((current) => draftEdits.withLineupFilled(current, saved))
      onClose()
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'Failed to update the lineup.'))
    }
  }

  return (
    <>
      <div className={classes.popoverLabel}>Start from lineup</div>
      {query.isError ? (
        <p className="px-2.5 py-1.5 text-xs text-error-text">Couldn't load lineups.</p>
      ) : null}
      {lineups.length === 0 && !query.isError ? (
        <p className="px-2.5 py-1.5 text-xs text-text-tertiary">No saved lineups yet.</p>
      ) : null}
      {lineups.map((lineup) => (
        <Button
          key={lineup.id}
          variant="unstyled"
          role="menuitem"
          className={cn(itemClass, 'items-start')}
          onClick={() => {
            edit((current) => draftEdits.withLineupFilled(current, lineup))
            onClose()
          }}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate">{lineup.name}</span>
            <span className="block truncate text-text-tertiary">
              {draftEdits.modelsLine(providerModels, lineup.models)}
            </span>
          </span>
          {draft.lineup?.id === lineup.id ? (
            <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent" />
          ) : null}
        </Button>
      ))}
      <div className={classes.separator} />
      <Button
        variant="unstyled"
        role="menuitem"
        disabled={draft.models.length === 0}
        className={itemClass}
        onClick={onSave}
      >
        <Icons.Save aria-hidden="true" className={ICON_CLASS} />
        Save as lineup…
      </Button>
      {edited && draft.lineup ? (
        <Button
          variant="unstyled"
          role="menuitem"
          disabled={saveMutation.isPending}
          className={itemClass}
          onClick={() => void update()}
        >
          <Icons.Save aria-hidden="true" className={ICON_CLASS} />
          Update “{draft.lineup.name}”
        </Button>
      ) : null}
      {draft.models.length > 0 ? (
        <Button
          variant="unstyled"
          role="menuitem"
          className={itemClass}
          onClick={() => {
            edit(draftEdits.withModelsCleared)
            onClose()
          }}
        >
          <X aria-hidden="true" className={ICON_CLASS} />
          Clear models
        </Button>
      ) : null}
      <Button
        variant="unstyled"
        role="menuitem"
        className={itemClass}
        onClick={() => {
          onClose()
          void navigate({ to: '/pages/$page', params: { page: 'waggle' } })
        }}
      >
        <Icons.SquarePen aria-hidden="true" className={ICON_CLASS} />
        Manage lineups…
      </Button>
      {error ? <p className="px-2.5 py-1.5 text-xs text-error-text">{error}</p> : null}
    </>
  )
}

function SaveLineupForm({
  draft,
  onDone,
  onCancel,
  peers,
}: {
  readonly draft: ParallelWaggleDraft
  readonly onDone: () => void
  readonly onCancel: () => void
  readonly peers: LineupMenuPeers
}) {
  const { classes, draftEdits } = peers
  const projectPath = peers.useComposerProjectPath()
  const edit = peers.useParallelWaggleEdits()
  const saveMutation = peers.useSaveLineupMutation(projectPath)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const canSave = name.trim().length > 0 && !saveMutation.isPending

  async function save() {
    if (!canSave) return
    try {
      const saved = await saveMutation.mutateAsync({
        name: name.trim(),
        models: draftEdits.lineupModelsOf(draft),
      })
      edit((current) => draftEdits.withLineupFilled(current, saved))
      onDone()
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'Failed to save the lineup.'))
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className={classes.popoverLabel}>Save as lineup</div>
      <div className="px-2.5 pb-1.5">
        <TextInput
          aria-label="Lineup name"
          inputSize="sm"
          placeholder="Lineup name"
          maxLength={peers.maxLineupNameLength}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {error ? <p className="px-2.5 pb-1.5 text-xs text-error-text">{error}</p> : null}
      <div className={cn(classes.field, 'justify-end')}>
        <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="secondary" size="xs" disabled={!canSave}>
          Save
        </Button>
      </div>
    </form>
  )
}
