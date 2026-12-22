import type { WagglePreset } from '@shared/types/waggle'
import { ArrowRight } from 'lucide-react'
import { ShrinkableSlot } from './ShrinkableSlot'
import { SequentialAgentChip } from './SequentialAgentChip'
import { SequentialPairPicker } from './SequentialPairPicker'
import { SequentialTurnsPopover } from './SequentialTurnsPopover'
import { WaggleModeButton } from './WaggleModeButton'

/**
 * The Sequential Waggle band: the Pair picker, the two agents (A → B) with a popover each, and the
 * turn rule at the right. Everything here applies to this message only.
 */
export function SequentialWaggleBand({ pair }: { readonly pair: WagglePreset }) {
  const [first, second] = pair.config.agents
  return (
    <>
      <WaggleModeButton mode="sequential" />
      <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-light" />
      <ShrinkableSlot>
        <SequentialPairPicker pair={pair} />
      </ShrinkableSlot>
      <ShrinkableSlot>
        <SequentialAgentChip index={0} agent={first} />
      </ShrinkableSlot>
      <ArrowRight aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
      <ShrinkableSlot>
        <SequentialAgentChip index={1} agent={second} />
      </ShrinkableSlot>
      <span aria-hidden="true" className="min-w-0 flex-1" />
      <SequentialTurnsPopover pair={pair} />
    </>
  )
}
