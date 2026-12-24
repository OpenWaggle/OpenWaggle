import type { WagglePreset } from '@shared/types/waggle'
import { Check, Plus } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import type { PairMenuLive, PairMenuPeers } from './sequential-pair-menu-peers'

/*
 * The body of the Pairs menu: the Pairs to pick and the Save as pair form. It loads on its own
 * when the Sequential Waggle band first shows, long before a press opens it, so the chat surface
 * carries only the trigger. What it needs of the composer, which the chat surface holds, comes in
 * as peers and, for what the composer's hooks return, as `live`: a module it imported itself would
 * leave the chat surface's chunks for one of its own.
 */

/** The open menu: the Pairs to pick, or the form that names a new Pair. */
export function SequentialPairMenuBody({
  pair,
  pairs,
  saving,
  onSave,
  onClose,
  onCancel,
  peers,
  live,
}: {
  readonly pair: WagglePreset
  readonly pairs: readonly WagglePreset[]
  /** The Save as pair form is showing in place of the Pairs. */
  readonly saving: boolean
  readonly onSave: () => void
  readonly onClose: () => void
  readonly onCancel: () => void
  readonly peers: PairMenuPeers
  readonly live: PairMenuLive
}) {
  return saving ? (
    <SavePairForm pair={pair} onDone={onClose} onCancel={onCancel} peers={peers} live={live} />
  ) : (
    <PairMenuItems
      pair={pair}
      pairs={pairs}
      onSave={onSave}
      onClose={onClose}
      peers={peers}
      setPair={live.setPair}
    />
  )
}

function agentsLine(pair: WagglePreset) {
  const [first, second] = pair.config.agents
  return `${first.label} → ${second.label}`
}

function PairGroup({
  label,
  pairs,
  selectedId,
  onPick,
  peers,
}: {
  readonly label: string
  readonly pairs: readonly WagglePreset[]
  readonly selectedId: string
  readonly onPick: (pair: WagglePreset) => void
  readonly peers: PairMenuPeers
}) {
  const itemClass = cn(peers.classes.denseMenuItem, 'min-h-8 py-1 text-xs')
  if (pairs.length === 0) return null
  return (
    <>
      <div className={peers.classes.popoverLabel}>{label}</div>
      {pairs.map((candidate) => (
        <Button
          key={candidate.id}
          variant="unstyled"
          role="menuitemradio"
          aria-checked={candidate.id === selectedId}
          className={cn(itemClass, 'items-start')}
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
  peers,
  setPair,
}: {
  readonly pair: WagglePreset
  readonly pairs: readonly WagglePreset[]
  readonly onSave: () => void
  readonly onClose: () => void
  readonly peers: PairMenuPeers
  readonly setPair: PairMenuLive['setPair']
}) {
  const itemClass = cn(peers.classes.denseMenuItem, 'min-h-8 py-1 text-xs')
  function pick(next: WagglePreset) {
    setPair(next)
    onClose()
  }
  return (
    <>
      <PairGroup
        peers={peers}
        label="Built-in pairs"
        pairs={pairs.filter((candidate) => candidate.isBuiltIn)}
        selectedId={pair.id}
        onPick={pick}
      />
      <PairGroup
        peers={peers}
        label="Custom pairs"
        pairs={pairs.filter((candidate) => !candidate.isBuiltIn)}
        selectedId={pair.id}
        onPick={pick}
      />
      <div className={peers.classes.separator} />
      <Button
        variant="unstyled"
        role="menuitem"
        className={itemClass}
        onClick={() => pick(peers.unsavedCustomPair())}
      >
        <Plus aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
        New custom pair…
      </Button>
      <Button variant="unstyled" role="menuitem" className={itemClass} onClick={onSave}>
        <peers.Icons.Save aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
        Save as pair…
      </Button>
    </>
  )
}

function SavePairForm({
  pair,
  onDone,
  onCancel,
  peers,
  live,
}: {
  readonly pair: WagglePreset
  readonly onDone: () => void
  readonly onCancel: () => void
  readonly peers: PairMenuPeers
  readonly live: PairMenuLive
}) {
  const { setPair, saveMutation } = live
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const canSave = name.trim().length > 0 && !saveMutation.isPending

  async function save() {
    if (!canSave) return
    try {
      const saved = await saveMutation.mutateAsync(peers.pairToSave(pair, name.trim()))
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
      <div className={peers.classes.popoverLabel}>Save as pair</div>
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
      <div className={cn(peers.classes.field, 'justify-end')}>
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
