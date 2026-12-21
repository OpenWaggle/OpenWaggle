import type { WagglePreset } from '@shared/types/waggle'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, Plus, Save } from 'lucide-react'
import { useState } from 'react'
import { useSaveWagglePresetMutation, wagglePresetsQueryOptions } from '@/queries/waggle-presets'
import { cn } from '@/shared/lib/cn'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import { pairToSave, pairWasEdited, unsavedCustomPair } from '../../lib/sequential-pair'
import { useComposerStore } from '../../state/composer-store'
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
const EMPTY_PAIRS: readonly WagglePreset[] = []

function agentsLine(pair: WagglePreset) {
  const [first, second] = pair.config.agents
  return `${first.label} → ${second.label}`
}

/**
 * The Pair this message runs: pick another, start a custom one, or keep this message's agents and
 * turns as a new Pair (Save as pair…). Picking a Pair replaces this message's changes to the last.
 */
export function SequentialPairPicker({ pair }: { readonly pair: WagglePreset }) {
  const projectPath = useComposerProjectPath()
  const pairs = useQuery(wagglePresetsQueryOptions(projectPath)).data ?? EMPTY_PAIRS
  const [view, setView] = useState<MenuView>('closed')
  const open = view !== 'closed'
  const edited = pairWasEdited(
    pair,
    pairs.find((saved) => saved.id === pair.id),
  )
  const label = edited ? `${pair.name} (edited)` : pair.name
  return (
    <Popover
      open={open}
      onOpenChange={(next) => setView(next ? 'menu' : 'closed')}
      placement="top-start"
      role={view === 'save' ? 'dialog' : 'menu'}
      ariaLabel={view === 'save' ? 'Save as pair' : 'Pairs'}
      className={view === 'save' ? DOCK_POPOVER_CLASS : DOCK_WIDE_POPOVER_CLASS}
      trigger={
        <Button
          variant="unstyled"
          aria-label={`Pair: ${label}`}
          className={cn(DOCK_QUIET_BUTTON_CLASS, 'text-text-primary')}
          onClick={() => setView(open ? 'closed' : 'menu')}
        >
          <span className="min-w-0 truncate">{label}</span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
        </Button>
      }
    >
      {view === 'save' ? (
        <SavePairForm
          pair={pair}
          onDone={() => setView('closed')}
          onCancel={() => setView('menu')}
        />
      ) : (
        <PairMenuItems
          pair={pair}
          pairs={pairs}
          onSave={() => setView('save')}
          onClose={() => setView('closed')}
        />
      )}
    </Popover>
  )
}

function PairGroup({
  label,
  pairs,
  selectedId,
  onPick,
}: {
  readonly label: string
  readonly pairs: readonly WagglePreset[]
  readonly selectedId: string
  readonly onPick: (pair: WagglePreset) => void
}) {
  if (pairs.length === 0) return null
  return (
    <>
      <div className={DOCK_POPOVER_LABEL_CLASS}>{label}</div>
      {pairs.map((candidate) => (
        <Button
          key={candidate.id}
          variant="unstyled"
          role="menuitemradio"
          aria-checked={candidate.id === selectedId}
          className={cn(ITEM_CLASS, 'items-start')}
          onClick={() => onPick(candidate)}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate">{candidate.name}</span>
            <span className="block truncate text-text-tertiary">{agentsLine(candidate)}</span>
          </span>
          {candidate.id === selectedId ? (
            <Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent" />
          ) : null}
        </Button>
      ))}
    </>
  )
}

function PairMenuItems({
  pair,
  pairs,
  onSave,
  onClose,
}: {
  readonly pair: WagglePreset
  readonly pairs: readonly WagglePreset[]
  readonly onSave: () => void
  readonly onClose: () => void
}) {
  const setPair = useComposerStore((state) => state.setSelectedWagglePreset)
  function pick(next: WagglePreset) {
    setPair(next)
    onClose()
  }
  return (
    <>
      <PairGroup
        label="Built-in pairs"
        pairs={pairs.filter((candidate) => candidate.isBuiltIn)}
        selectedId={pair.id}
        onPick={pick}
      />
      <PairGroup
        label="Custom pairs"
        pairs={pairs.filter((candidate) => !candidate.isBuiltIn)}
        selectedId={pair.id}
        onPick={pick}
      />
      <div className={DOCK_SEPARATOR_CLASS} />
      <Button
        variant="unstyled"
        role="menuitem"
        className={ITEM_CLASS}
        onClick={() => pick(unsavedCustomPair())}
      >
        <Plus aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
        New custom pair…
      </Button>
      <Button variant="unstyled" role="menuitem" className={ITEM_CLASS} onClick={onSave}>
        <Save aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
        Save as pair…
      </Button>
    </>
  )
}

function SavePairForm({
  pair,
  onDone,
  onCancel,
}: {
  readonly pair: WagglePreset
  readonly onDone: () => void
  readonly onCancel: () => void
}) {
  const projectPath = useComposerProjectPath()
  const setPair = useComposerStore((state) => state.setSelectedWagglePreset)
  const saveMutation = useSaveWagglePresetMutation(projectPath)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const canSave = name.trim().length > 0 && !saveMutation.isPending

  async function save() {
    if (!canSave) return
    try {
      const saved = await saveMutation.mutateAsync(pairToSave(pair, name.trim()))
      // The message now runs the saved Pair, which is what it was changed into.
      setPair(saved)
      onDone()
    } catch (cause) {
      setError(ipcFailureMessage(cause, 'Failed to save the pair.'))
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className={DOCK_POPOVER_LABEL_CLASS}>Save as pair</div>
      <div className="px-2.5 pb-1.5">
        <TextInput
          aria-label="Pair name"
          inputSize="sm"
          placeholder="Pair name"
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
