import { Check, Circle, Hourglass, LoaderCircle, X } from 'lucide-react'
import type { LaunchStepView } from '../lib/worktree-launch-steps'

function StepIcon({ state }: Pick<LaunchStepView, 'state'>) {
  if (state === 'complete') {
    return <Check aria-hidden="true" className="size-3.5 text-success" />
  }
  if (state === 'active') {
    return <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin text-progress" />
  }
  if (state === 'failed') return <X aria-hidden="true" className="size-3.5 text-status-error" />
  if (state === 'waiting') return <Hourglass aria-hidden="true" className="size-3.5 text-warning" />
  return <Circle aria-hidden="true" className="size-3.5 text-text-muted" />
}

/** One step of a launch card, its icon and colour by its state. */
export function WorktreeStep({ label, state }: Pick<LaunchStepView, 'label' | 'state'>) {
  return (
    <div
      data-state={state}
      className={`flex items-center gap-2 text-sm ${
        state === 'active'
          ? 'text-progress'
          : state === 'complete' || state === 'waiting'
            ? 'text-text-secondary'
            : state === 'failed'
              ? 'text-error-text'
              : 'text-text-tertiary'
      }`}
    >
      <StepIcon state={state} />
      <span>{label}</span>
    </div>
  )
}
