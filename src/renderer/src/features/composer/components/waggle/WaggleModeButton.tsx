import { Check, ChevronDown, GitBranch, Waypoints } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS } from '@/shared/ui/menu-styles'
import { useWaggleModeChoices } from '../../hooks/useWaggleModeChoices'
import { DockPopover } from './DockPopover'
import { DOCK_MODE_BUTTON_CLASS, DOCK_POPOVER_CLASS, DOCK_SEPARATOR_CLASS } from './dock-styles'

const MODE_ICON = { parallel: GitBranch, sequential: Waypoints } as const
const MODE_NAME = { parallel: 'Parallel', sequential: 'Sequential' } as const

const MENU_ITEM_CLASS = cn(DENSE_MENU_ITEM_CLASS, 'min-h-8 justify-between py-1 text-xs')

/** The band's first control: which Waggle mode this message is in, and the way back to a plain Session. */
export function WaggleModeButton({ mode }: { readonly mode: 'parallel' | 'sequential' }) {
  const { modes, leaveWaggle } = useWaggleModeChoices()
  const Icon = MODE_ICON[mode]
  return (
    <DockPopover
      role="menu"
      ariaLabel="Waggle mode"
      className={DOCK_POPOVER_CLASS}
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          aria-label={`Waggle mode: ${MODE_NAME[mode]}`}
          className={DOCK_MODE_BUTTON_CLASS}
          onClick={toggle}
        >
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="@max-md/waggle-band:sr-only">{MODE_NAME[mode]}</span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
        </Button>
      )}
    >
      {(close) => (
        <>
          {modes.map((choice) => (
            <Button
              key={choice.id}
              variant="unstyled"
              role="menuitemradio"
              aria-checked={choice.selected}
              className={MENU_ITEM_CLASS}
              onClick={() => {
                choice.onSelect()
                close()
              }}
            >
              <span>{choice.label}</span>
              {choice.selected ? (
                <Check aria-hidden="true" className="size-3.5 text-accent" />
              ) : null}
            </Button>
          ))}
          <div className={DOCK_SEPARATOR_CLASS} />
          <Button
            variant="unstyled"
            role="menuitem"
            className={MENU_ITEM_CLASS}
            onClick={() => {
              leaveWaggle()
              close()
            }}
          >
            Standard session
          </Button>
        </>
      )}
    </DockPopover>
  )
}
