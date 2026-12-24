import { PARALLEL_WAGGLE_WORKSPACE_MODES } from '@shared/constants/parallel-waggle'
import type { ParallelWaggleWorkspaceMode } from '@shared/types/parallel-waggle'
import { Check, ChevronDown, Folder, Layers } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  CONTEXT_MENU_TRIGGER_CLASS,
  DENSE_MENU_ITEM_CLASS,
  DOCK_MENU_POPOVER_CLASS,
  MENU_SECTION_LABEL_CLASS,
} from '@/shared/ui/menu-styles'
import { Popover } from '@/shared/ui/Popover'
import { useParallelWaggleEdits } from '../../hooks/useParallelWaggleEdits'
import { useParallelWaggleSettings } from '../../hooks/useParallelWaggleSettings'
import { PARALLEL_WORKSPACE_LABEL, type ParallelWaggleDraft } from '../../lib/parallel-waggle-draft'

const WORKSPACE_ICON = {
  'separate-worktrees': Layers,
  'shared-folder': Folder,
} as const satisfies Record<ParallelWaggleWorkspaceMode, typeof Layers>

const WORKSPACE_DESCRIPTION = {
  'separate-worktrees': 'Each attempt gets its own checkout on its own branch',
  'shared-folder': 'Every attempt works in the opened folder',
} as const satisfies Record<ParallelWaggleWorkspaceMode, string>

/**
 * Where this message's Attempts run, in the place of "Current checkout" in the upper dock while the
 * message is a Parallel Waggle. It overrides the Waggle Mode page's default for this message only;
 * the saved default stays. A Chat has no folder to share or branch, so it has no such control.
 */
export function ParallelWorkspaceControl({ draft }: { readonly draft: ParallelWaggleDraft }) {
  const [open, setOpen] = useState(false)
  const { settings } = useParallelWaggleSettings(draft)
  const edit = useParallelWaggleEdits()
  const Icon = WORKSPACE_ICON[settings.workspace]
  return (
    <div className="flex min-w-0 items-center text-sm text-text-tertiary">
      <Popover
        className={DOCK_MENU_POPOVER_CLASS}
        onOpenChange={setOpen}
        open={open}
        placement="top-start"
        role="menu"
        trigger={({ toggle }) => (
          <Button
            aria-label={`Where attempts run: ${PARALLEL_WORKSPACE_LABEL[settings.workspace]}`}
            className={cn(CONTEXT_MENU_TRIGGER_CLASS, 'bg-accent-fill/12 text-text-primary')}
            onClick={toggle}
            title={PARALLEL_WORKSPACE_LABEL[settings.workspace]}
            variant="unstyled"
          >
            <Icon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
            <span className="min-w-0 truncate @max-xl/session-dock:hidden">
              {PARALLEL_WORKSPACE_LABEL[settings.workspace]}
            </span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-text-muted" />
          </Button>
        )}
      >
        <div className={MENU_SECTION_LABEL_CLASS}>Where attempts run</div>
        {PARALLEL_WAGGLE_WORKSPACE_MODES.map((workspace) => {
          const OptionIcon = WORKSPACE_ICON[workspace]
          const checked = workspace === settings.workspace
          return (
            <Button
              aria-checked={checked}
              className={DENSE_MENU_ITEM_CLASS}
              key={workspace}
              onClick={() => {
                edit((current) => ({
                  ...current,
                  overrides: { ...current.overrides, workspace },
                }))
                setOpen(false)
              }}
              role="menuitemradio"
              variant="unstyled"
            >
              <OptionIcon aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="font-medium text-text-primary">
                  {PARALLEL_WORKSPACE_LABEL[workspace]}
                </span>
                <span className="text-xs font-normal text-text-tertiary">
                  {WORKSPACE_DESCRIPTION[workspace]}
                </span>
              </span>
              {checked ? (
                <Check aria-hidden="true" className="size-4 shrink-0 text-accent" />
              ) : null}
            </Button>
          )
        })}
      </Popover>
    </div>
  )
}
