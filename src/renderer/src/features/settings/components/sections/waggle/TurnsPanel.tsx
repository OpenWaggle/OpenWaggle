import { MAX_WAGGLE_MAX_TURNS, MIN_WAGGLE_MAX_TURNS, type WaggleConfig } from '@shared/types/waggle'
import { AGENT_BG } from '@/features/waggle/lib'
import { cn } from '@/shared/lib/cn'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { turnCells, turnSummarySentence } from '../../../lib/waggle-pairs'
import { WagglePanel, WaggleSettingRow } from './waggle-page-primitives'

interface TurnsPanelProps {
  readonly config: WaggleConfig
  readonly readOnly: boolean
  readonly onMaxTurnsChange: (maxTurns: number) => void
  readonly onStopEarlyChange: (stopEarlyOnAgreement: boolean) => void
}

/**
 * The turn rule of the selected Pair: Max turns (2 to 20), Stop early on agreement, a strip with
 * one cell per turn in its agent's color, and a sentence that sums it up. With early stop on, the
 * cells after the first exchange are dimmed: they may never be played.
 */
export function TurnsPanel({
  config,
  readOnly,
  onMaxTurnsChange,
  onStopEarlyChange,
}: TurnsPanelProps) {
  return (
    <WagglePanel className="overflow-hidden">
      <WaggleSettingRow
        title="Max turns"
        description="Replies from both agents together. You can press Stop at any time."
      >
        <NumberStepper
          label="Max turns"
          value={config.stop.maxTurns}
          minimum={MIN_WAGGLE_MAX_TURNS}
          maximum={MAX_WAGGLE_MAX_TURNS}
          disabled={readOnly}
          onValueChange={onMaxTurnsChange}
        />
      </WaggleSettingRow>
      <WaggleSettingRow
        title="Stop early on agreement"
        description="Each agent can say it has nothing left to add. When both have, the waggle ends."
      >
        <ToggleSwitch
          label="Stop early on agreement"
          checked={config.stop.stopEarlyOnAgreement}
          disabled={readOnly}
          onCheckedChange={onStopEarlyChange}
        />
      </WaggleSettingRow>
      <div className="flex flex-col gap-3 border-t border-border bg-bg px-5 py-4">
        <ol className="m-0 flex list-none flex-wrap items-center gap-1.5 p-0" aria-label="Turns">
          {turnCells(config).map((cell) => (
            <li
              key={cell.turn}
              title={`Turn ${String(cell.turn)}: ${cell.agent.label}`}
              className={cn(
                'flex size-6.5 items-center justify-center rounded-md font-mono text-xs font-semibold text-bg tabular-nums',
                AGENT_BG[cell.agent.color],
                cell.mayBeSkipped && 'opacity-35',
              )}
            >
              {cell.turn}
            </li>
          ))}
        </ol>
        <p className="m-0 text-xs text-text-tertiary">{turnSummarySentence(config)}</p>
      </div>
    </WagglePanel>
  )
}
