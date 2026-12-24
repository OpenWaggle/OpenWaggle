import { MAX_LINEUP_NAME_LENGTH } from '@shared/constants/parallel-waggle'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown, List, Save, SquarePen } from 'lucide-react'
import { type ComponentProps, useState } from 'react'
import { lineupsQueryOptions, useSaveLineupMutation } from '@/queries/parallel-waggle'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useComposerProjectPath } from '../../hooks/useComposerProjectPath'
import { useDockModels } from '../../hooks/useDockModels'
import { useLoadedModule } from '../../hooks/useLoadedModule'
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
import type { ParallelLineupMenuBody } from './ParallelLineupMenuBody'
import type { LineupMenuPeers } from './parallel-lineup-menu-peers'

type MenuView = 'closed' | 'menu' | 'save'

// The menu's body is not part of the chat's first paint (`ParallelLineupMenuBody`).
const loadBody = () => import('./ParallelLineupMenuBody')

const PEERS: LineupMenuPeers = {
  draftEdits: { lineupModelsOf, lineupWasEdited, modelsLine, withLineupFilled, withModelsCleared },
  classes: {
    denseMenuItem: DENSE_MENU_ITEM_CLASS,
    popoverLabel: DOCK_POPOVER_LABEL_CLASS,
    separator: DOCK_SEPARATOR_CLASS,
    field: DOCK_FIELD_CLASS,
  },
  Icons: { Save, SquarePen },
  maxLineupNameLength: MAX_LINEUP_NAME_LENGTH,
}

type BodyProps = ComponentProps<typeof ParallelLineupMenuBody>

/**
 * The open menu: it calls the composer's hooks for the body, which cannot import them, and only
 * while the menu is open, so the saved Lineups are read when a person asks for them.
 */
function OpenLineupMenu({
  Body,
  ...props
}: Omit<BodyProps, 'peers' | 'live'> & { readonly Body: typeof ParallelLineupMenuBody }) {
  const projectPath = useComposerProjectPath()
  const navigate = useNavigate()
  const edit = useParallelWaggleEdits()
  const { providerModels } = useDockModels()
  const lineups = useQuery(lineupsQueryOptions(projectPath))
  const saveMutation = useSaveLineupMutation(projectPath)
  return (
    <Body
      {...props}
      peers={PEERS}
      live={{
        navigate,
        edit,
        providerModels,
        lineups: lineups.data,
        lineupsFailed: lineups.isError,
        saveMutation,
      }}
    />
  )
}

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
      {loaded.status === 'loaded' ? (
        <OpenLineupMenu
          Body={loaded.module.ParallelLineupMenuBody}
          draft={draft}
          saving={view === 'save'}
          onSave={() => setView('save')}
          onClose={() => setView('closed')}
          onCancel={() => setView('menu')}
        />
      ) : null}
    </Popover>
  )
}
