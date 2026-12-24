import type { WagglePreset } from '@shared/types/waggle'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Save } from 'lucide-react'
import { useState } from 'react'
import { useSaveWagglePresetMutation, wagglePresetsQueryOptions } from '@/queries/waggle-presets'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import { useLoadedModule } from '../../hooks/useLoadedModule'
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
import type { PairMenuPeers } from './sequential-pair-menu-peers'

type MenuView = 'closed' | 'menu' | 'save'

const EMPTY_PAIRS: readonly WagglePreset[] = []

// The menu's body is not part of the chat's first paint (`SequentialPairMenuBody`).
const loadBody = () => import('./SequentialPairMenuBody')

const PEERS: PairMenuPeers = {
  unsavedCustomPair,
  pairToSave,
  classes: {
    denseMenuItem: DENSE_MENU_ITEM_CLASS,
    popoverLabel: DOCK_POPOVER_LABEL_CLASS,
    separator: DOCK_SEPARATOR_CLASS,
    field: DOCK_FIELD_CLASS,
  },
  Icons: { Save },
}

/**
 * The Pair this message runs: pick another, start a custom one, or keep this message's agents and
 * turns as a new Pair (Save as pair…). Picking a Pair replaces this message's changes to the last.
 */
export function SequentialPairPicker({ pair }: { readonly pair: WagglePreset }) {
  const projectPath = useComposerProjectPath()
  const pairs = useQuery(wagglePresetsQueryOptions(projectPath)).data ?? EMPTY_PAIRS
  // The body cannot import the composer's hooks, so their results go to it (`PairMenuLive`).
  const setPair = useComposerStore((state) => state.setSelectedWagglePreset)
  const saveMutation = useSaveWagglePresetMutation(projectPath)
  const [view, setView] = useState<MenuView>('closed')
  const open = view !== 'closed'
  const edited = pairWasEdited(
    pair,
    pairs.find((saved) => saved.id === pair.id),
  )
  const label = edited ? `${pair.name} (edited)` : pair.name
  // The body loads when the band shows, so the menu opens with its items (`useLoadedModule`).
  const loaded = useLoadedModule(loadBody)
  // The open menu shows a failed load to the error boundary, as a lazy body would.
  if (open && loaded.status === 'failed') throw loaded.error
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
      {loaded.status === 'loaded' ? (
        <loaded.module.SequentialPairMenuBody
          pair={pair}
          pairs={pairs}
          saving={view === 'save'}
          onSave={() => setView('save')}
          onClose={() => setView('closed')}
          onCancel={() => setView('menu')}
          peers={PEERS}
          live={{ setPair, saveMutation }}
        />
      ) : null}
    </Popover>
  )
}
