import { MAX_WAGGLE_MAX_TURNS, MIN_WAGGLE_MAX_TURNS, type WagglePreset } from '@shared/types/waggle'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { useSequentialEdits } from '../../hooks/useSequentialEdits'
import { turnsDescription, turnsSummary, withStop } from '../../lib/sequential-pair'
import { DockPopover } from './DockPopover'
import {
  DOCK_FIELD_CLASS,
  DOCK_QUIET_BUTTON_CLASS,
  DOCK_SEPARATOR_CLASS,
  DOCK_WIDE_POPOVER_CLASS,
} from './dock-styles'

/**
 * The turn rule of this message: Max turns (always enforced) and Stop early on agreement. It
 * stays at the band's right edge, a quiet summary until opened.
 */
export function SequentialTurnsPopover({ pair }: { readonly pair: WagglePreset }) {
  const edit = useSequentialEdits()
  const { maxTurns, stopEarlyOnAgreement } = pair.config.stop
  return (
    <DockPopover
      ariaLabel="Turns"
      className={DOCK_WIDE_POPOVER_CLASS}
      placement="top-end"
      trigger={({ toggle }) => (
        <Button
          variant="unstyled"
          aria-label={`Turns: ${turnsDescription(pair.config)}`}
          title={turnsDescription(pair.config)}
          className={`${DOCK_QUIET_BUTTON_CLASS} shrink-0`}
          onClick={toggle}
        >
          <span className="min-w-0 truncate">{turnsSummary(pair.config)}</span>
          <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
        </Button>
      )}
    >
      {() => (
        <>
          <div className={DOCK_FIELD_CLASS}>
            <span>
              <span className="block text-text-primary">Max turns</span>
              <span className="block text-text-tertiary">Replies from both agents together</span>
            </span>
            <NumberStepper
              label="Max turns"
              value={maxTurns}
              minimum={MIN_WAGGLE_MAX_TURNS}
              maximum={MAX_WAGGLE_MAX_TURNS}
              onValueChange={(value) => edit((current) => withStop(current, { maxTurns: value }))}
            />
          </div>
          <div className={DOCK_SEPARATOR_CLASS} />
          <div className={DOCK_FIELD_CLASS}>
            <span>
              <span className="block text-text-primary">Stop early on agreement</span>
              <span className="block text-text-tertiary">Ends once both agents agree</span>
            </span>
            <ToggleSwitch
              size="compact"
              label="Stop early on agreement"
              checked={stopEarlyOnAgreement}
              onCheckedChange={(checked) =>
                edit((current) => withStop(current, { stopEarlyOnAgreement: checked }))
              }
            />
          </div>
        </>
      )}
    </DockPopover>
  )
}
