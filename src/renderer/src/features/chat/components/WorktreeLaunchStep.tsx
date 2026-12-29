import { Check, Circle, Hourglass, LoaderCircle, X } from 'lucide-react'
import { formatLaunchDuration, type LaunchStepView } from '../lib/worktree-launch-steps'

/** The icon keeps its size when a long label, such as the worktree's branch, wraps. */
const ICON = 'size-3.5 shrink-0'
const MAX_PERCENT = 100

const STEP_TONE_CLASS = {
  active: 'text-progress',
  complete: 'text-text-secondary',
  waiting: 'text-text-secondary',
  failed: 'text-error-text',
  pending: 'text-text-tertiary',
} as const

function StepIcon({ state }: Pick<LaunchStepView, 'state'>) {
  if (state === 'complete') {
    return <Check aria-hidden="true" className={`${ICON} text-success`} />
  }
  if (state === 'active') {
    return <LoaderCircle aria-hidden="true" className={`${ICON} animate-spin text-progress`} />
  }
  if (state === 'failed') return <X aria-hidden="true" className={`${ICON} text-error-text`} />
  if (state === 'waiting') {
    return <Hourglass aria-hidden="true" className={`${ICON} text-warning`} />
  }
  return <Circle aria-hidden="true" className={`${ICON} text-text-muted`} />
}

function stepDurationText(input: {
  readonly state: LaunchStepView['state']
  readonly startedAt?: number
  readonly completedAt?: number
  readonly now?: number
  readonly settledAt?: number
}) {
  if (input.startedAt === undefined) return ''
  if (input.completedAt !== undefined) {
    return formatLaunchDuration(input.completedAt - input.startedAt)
  }
  if (input.state === 'active' && input.now !== undefined) {
    return formatLaunchDuration(input.now - input.startedAt)
  }
  if (input.state === 'failed' && input.settledAt !== undefined) {
    return formatLaunchDuration(input.settledAt - input.startedAt)
  }
  return ''
}

function clampProgressPercent(state: LaunchStepView['state'], value: number | undefined) {
  if (state !== 'active' || value === undefined) return null
  return Math.min(MAX_PERCENT, Math.max(0, Math.round(value)))
}

function CheckoutProgressBar({ percent }: { readonly percent: number }) {
  return (
    <div
      aria-label="Checkout progress"
      aria-valuemax={MAX_PERCENT}
      aria-valuemin={0}
      aria-valuenow={percent}
      className="ml-5.5 h-1 overflow-hidden rounded-full bg-bg-tertiary"
      role="progressbar"
    >
      <div
        className="h-full rounded-full bg-progress transition-[width] duration-200"
        style={{ width: `${String(percent)}%` }}
      />
    </div>
  )
}

interface WorktreeStepProps extends Pick<LaunchStepView, 'label' | 'state'> {
  readonly startedAt?: number
  readonly completedAt?: number
  readonly progressPercentage?: number
  readonly now?: number
  readonly settledAt?: number
}

/** One step of a launch card, its icon, colour, live duration and optional checkout progress bar. */
export function WorktreeStep({
  label,
  state,
  startedAt,
  completedAt,
  progressPercentage,
  now,
  settledAt,
}: WorktreeStepProps) {
  const duration = stepDurationText({
    state,
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(completedAt === undefined ? {} : { completedAt }),
    ...(now === undefined ? {} : { now }),
    ...(settledAt === undefined ? {} : { settledAt }),
  })
  const percent = clampProgressPercent(state, progressPercentage)

  return (
    <div className="space-y-1.5">
      <div
        data-state={state}
        className={`flex items-center gap-2 text-sm ${STEP_TONE_CLASS[state]}`}
      >
        <StepIcon state={state} />
        <span className="min-w-0 flex-1">{label}</span>
        {percent !== null ? (
          <span className="shrink-0 font-mono text-xs tabular-nums text-progress">
            {String(percent)}%
          </span>
        ) : null}
        {duration ? (
          <span className="shrink-0 font-mono text-xs tabular-nums text-text-muted">
            {duration}
          </span>
        ) : null}
      </div>
      {percent !== null ? <CheckoutProgressBar percent={percent} /> : null}
    </div>
  )
}
