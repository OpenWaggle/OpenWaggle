import { MAX_LINEUP_NAME_LENGTH } from '@shared/constants/parallel-waggle'
import type { Lineup } from '@shared/types/parallel-waggle'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Check, ChevronDown, List, Save, SquarePen, X } from 'lucide-react'
import { useState } from 'react'
import { lineupsQueryOptions, useSaveLineupMutation } from '@/queries/parallel-waggle'
import { cn } from '@/shared/lib/cn'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import { useDockModels } from '../../hooks/useDockModels'
import { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import {
  lineupModelsOf,
  lineupWasEdited,
  modelsLine,
  type ParallelWaggleDraft,
  withLineupFilled,
  withModelsCleared,
} from '../../lib/parallel-waggle-draft'
import {
  DOCK_FIELD_CLASS,
  DOCK_POPOVER_CLASS,
  DOCK_POPOVER_LABEL_CLASS,
  DOCK_QUIET_BUTTON_CLASS,
  DOCK_SEPARATOR_CLASS,
  DOCK_WIDE_POPOVER_CLASS,
} from './dock-styles'

type MenuView = 'closed' | 'menu' | 'save'

const ITEM_CLASS = cn(DENSE_MENU_ITEM_CLASS, 'min-h-8 py-1 text-xs')
const ICON_CLASS = 'size-3.5 shrink-0 text-text-tertiary'
const EMPTY_LINEUPS: readonly Lineup[] = []

/** The lineup the chips came from, or null: with none and models already there it is an icon. */
function triggerText(draft: ParallelWaggleDraft) {
  if (!draft.lineup) return draft.models.length === 0 ? 'Start from lineup' : null
  return lineupWasEdited(draft) ? `${draft.lineup.name} (edited)` : draft.lineup.name
}

/**
 * Start from lineup: fills the band with a saved Lineup's models. Save as lineup… and Update
 * "<name>" (only when the chips came from a Lineup and were edited) store the band's models;
 * Clear models empties it; Manage lineups… opens the Waggle Mode page.
 */
export function ParallelLineupMenu({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const [view, setView] = useState<MenuView>('closed')
  const open = view !== 'closed'
  const label = triggerText(draft)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => setView(next ? 'menu' : 'closed')}
      placement="top-start"
      role={view === 'save' ? 'dialog' : 'menu'}
      ariaLabel={view === 'save' ? 'Save as lineup' : 'Lineups'}
      className={view === 'save' ? DOCK_POPOVER_CLASS : DOCK_WIDE_POPOVER_CLASS}
      trigger={
        <Button
          variant="unstyled"
          aria-label="Lineups"
          title={triggerText(draft) ?? 'Start from lineup'}
          className={cn(DOCK_QUIET_BUTTON_CLASS, 'shrink-0')}
          onClick={() => setView(open ? 'closed' : 'menu')}
        >
          <List aria-hidden="true" className="size-3.5 shrink-0" />
          {label === null ? null : <span className="max-w-20 min-w-0 truncate">{label}</span>}
          {label === null ? null : <ChevronDown aria-hidden="true" className="size-3 shrink-0" />}
        </Button>
      }
    >
      {view === 'save' ? (
        <SaveLineupForm
          draft={draft}
          onDone={() => setView('closed')}
          onCancel={() => setView('menu')}
        />
      ) : (
        <LineupMenuItems
          draft={draft}
          onSave={() => setView('save')}
          onClose={() => setView('closed')}
        />
      )}
    </Popover>
  )
}

function LineupMenuItems({
  draft,
  onSave,
  onClose,
}: {
  readonly draft: ParallelWaggleDraft
  readonly onSave: () => void
  readonly onClose: () => void
}) {
  const projectPath = useComposerProjectPath()
  const navigate = useNavigate()
  const edit = useParallelWaggleEdits()
  const { providerModels } = useDockModels()
  const query = useQuery(lineupsQueryOptions(projectPath))
  const saveMutation = useSaveLineupMutation(projectPath)
  const [error, setError] = useState<string | null>(null)
  const lineups = query.data ?? EMPTY_LINEUPS
  const edited = lineupWasEdited(draft)

  async function update() {
    if (!draft.lineup) return
    try {
      const saved = await saveMutation.mutateAsync({
        id: draft.lineup.id,
        name: draft.lineup.name,
        models: lineupModelsOf(draft),
      })
      edit((current) => withLineupFilled(current, saved))
      onClose()
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'Failed to update the lineup.'))
    }
  }

  return (
    <>
      <div className={DOCK_POPOVER_LABEL_CLASS}>Start from lineup</div>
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
          className={cn(ITEM_CLASS, 'items-start')}
          onClick={() => {
            edit((current) => withLineupFilled(current, lineup))
            onClose()
          }}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate">{lineup.name}</span>
            <span className="block truncate text-text-tertiary">
              {modelsLine(providerModels, lineup.models)}
            </span>
          </span>
          {draft.lineup?.id === lineup.id ? (
            <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent" />
          ) : null}
        </Button>
      ))}
      <div className={DOCK_SEPARATOR_CLASS} />
      <Button
        variant="unstyled"
        role="menuitem"
        disabled={draft.models.length === 0}
        className={ITEM_CLASS}
        onClick={onSave}
      >
        <Save aria-hidden="true" className={ICON_CLASS} />
        Save as lineup…
      </Button>
      {edited && draft.lineup ? (
        <Button
          variant="unstyled"
          role="menuitem"
          disabled={saveMutation.isPending}
          className={ITEM_CLASS}
          onClick={() => void update()}
        >
          <Save aria-hidden="true" className={ICON_CLASS} />
          Update “{draft.lineup.name}”
        </Button>
      ) : null}
      {draft.models.length > 0 ? (
        <Button
          variant="unstyled"
          role="menuitem"
          className={ITEM_CLASS}
          onClick={() => {
            edit(withModelsCleared)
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
        className={ITEM_CLASS}
        onClick={() => {
          onClose()
          void navigate({ to: '/pages/$page', params: { page: 'waggle' } })
        }}
      >
        <SquarePen aria-hidden="true" className={ICON_CLASS} />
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
}: {
  readonly draft: ParallelWaggleDraft
  readonly onDone: () => void
  readonly onCancel: () => void
}) {
  const projectPath = useComposerProjectPath()
  const edit = useParallelWaggleEdits()
  const saveMutation = useSaveLineupMutation(projectPath)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const canSave = name.trim().length > 0 && !saveMutation.isPending

  async function save() {
    if (!canSave) return
    try {
      const saved = await saveMutation.mutateAsync({
        name: name.trim(),
        models: lineupModelsOf(draft),
      })
      edit((current) => withLineupFilled(current, saved))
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
      <div className={DOCK_POPOVER_LABEL_CLASS}>Save as lineup</div>
      <div className="px-2.5 pb-1.5">
        <TextInput
          aria-label="Lineup name"
          inputSize="sm"
          placeholder="Lineup name"
          maxLength={MAX_LINEUP_NAME_LENGTH}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {error ? <p className="px-2.5 pb-1.5 text-xs text-error-text">{error}</p> : null}
      <div className={cn(DOCK_FIELD_CLASS, 'justify-end')}>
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
