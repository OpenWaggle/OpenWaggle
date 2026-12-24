import { THINKING_LEVEL_LABELS } from '@shared/constants/thinking-level-labels'
import { SupportedModelId } from '@shared/types/brand'
import { GitMerge } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import { Select } from '@/shared/ui/Select'
import type { useFuseFlow } from '../hooks/useFuseFlow'
import { fusionModeLabel } from '../lib/parallel-waggle-groups'
import { ModelOptions } from '@/features/providers/components'

/** The Keep confirmation the bar shows for one member. */
export interface KeepConfirmation {
  readonly name: string
  readonly removeOtherWorktrees: boolean
  readonly onRemoveOtherWorktreesChange: (remove: boolean) => void
  readonly onCancel: () => void
  readonly onConfirm: () => void
}

type FuseFlow = ReturnType<typeof useFuseFlow>

function BarFrame({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-6">
      <div
        role="region"
        aria-label={label}
        className="pointer-events-auto flex w-full max-w-3xl items-center gap-2.5 rounded-xl border border-border bg-bg-secondary px-3.5 py-2.5 shadow-lg"
      >
        {children}
      </div>
    </div>
  )
}

function IdleBar({
  hasFusion,
  canFuse,
  onFuse,
}: {
  readonly hasFusion: boolean
  readonly canFuse: boolean
  readonly onFuse: () => void
}) {
  return (
    <BarFrame label="Overview actions">
      <span className="min-w-0 flex-1 text-xs text-text-tertiary">
        Open any result to continue working, Keep one, or Fuse selected attempts.
      </span>
      <Button
        variant="primary"
        size="sm"
        disabled={!canFuse}
        leftIcon={<GitMerge aria-hidden="true" className="size-3.5" />}
        onClick={onFuse}
      >
        {hasFusion ? 'Fuse again' : 'Fuse results'}
      </Button>
    </BarFrame>
  )
}

function FuseBar({
  fuse,
  totalAttempts,
  busy,
  onStart,
}: {
  readonly fuse: FuseFlow
  readonly totalAttempts: number
  readonly busy: boolean
  readonly onStart: () => void
}) {
  return (
    <BarFrame label="Fuse results">
      <GitMerge aria-hidden="true" className="size-4 flex-none text-accent" />
      <label htmlFor="parallel-waggle-fusion-model" className="text-xs text-text-secondary">
        Fuse with
      </label>
      <Select
        id="parallel-waggle-fusion-model"
        selectSize="xs"
        className="min-w-0 max-w-44"
        value={fuse.model ?? ''}
        onChange={(event) => fuse.chooseModel(SupportedModelId(event.target.value))}
      >
        <ModelOptions models={fuse.models} />
      </Select>
      {fuse.thinkingLevels.length > 1 ? (
        <Select
          id="parallel-waggle-fusion-thinking"
          aria-label="Fusion thinking level"
          selectSize="xs"
          className="w-24 flex-none"
          value={fuse.thinkingLevel}
          onChange={(event) => {
            const level = fuse.thinkingLevels.find((candidate) => candidate === event.target.value)
            if (level) fuse.chooseThinkingLevel(level)
          }}
        >
          {fuse.thinkingLevels.map((level) => (
            <option key={level} value={level}>
              {THINKING_LEVEL_LABELS[level]}
            </option>
          ))}
        </Select>
      ) : null}
      <span className="hidden truncate text-xs text-text-tertiary @min-[560px]/settings:inline">
        {fusionModeLabel(fuse.mode)}
      </span>
      <span className="ml-auto flex-none text-xs text-text-tertiary">
        {`${String(fuse.selected.length)} of ${String(totalAttempts)} selected`}
      </span>
      <Button variant="ghost" size="sm" disabled={busy} onClick={fuse.cancel}>
        Cancel
      </Button>
      <Button variant="primary" size="sm" disabled={!fuse.canStart || busy} onClick={onStart}>
        Start fusion
      </Button>
    </BarFrame>
  )
}

function KeepBar({ keep, busy }: { readonly keep: KeepConfirmation; readonly busy: boolean }) {
  // A small bar that renders rarely: unmemoized, it fits the initial bundle with Escape added.
  'use no memo'
  // Escape cancels as Cancel does, and does nothing while Keep runs and Cancel is off.
  useEscapeHotkey(keep.onCancel, { enabled: !busy })
  return (
    <BarFrame label="Keep confirmation">
      <span className="min-w-0 truncate text-xs text-text-primary">
        Keep <strong className="font-semibold">{keep.name}</strong> and archive the others?
      </span>
      <Checkbox
        label="Also remove other worktrees"
        labelClassName="flex-none text-xs text-text-tertiary"
        checked={keep.removeOtherWorktrees}
        onChange={(event) => keep.onRemoveOtherWorktreesChange(event.target.checked)}
      />
      <span className="ml-auto flex flex-none items-center gap-1.5">
        {/* Keep archives the other members, so the bar opens on Cancel (docs/agents/design.md). */}
        <Button variant="ghost" size="sm" disabled={busy} autoFocus onClick={keep.onCancel}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={keep.onConfirm}>
          Keep
        </Button>
      </span>
    </BarFrame>
  )
}

/**
 * The floating bar at the bottom of the Overview: an idle hint with "Fuse results" ("Fuse again"
 * once a Fusion exists), the selection controls while choosing what to fuse, or the Keep
 * confirmation for one member.
 */
export function OverviewBar({
  hasFusion,
  canFuse,
  fuse,
  totalAttempts,
  keep,
  busy,
  onStartFusion,
}: {
  readonly hasFusion: boolean
  readonly canFuse: boolean
  readonly fuse: FuseFlow
  readonly totalAttempts: number
  readonly keep: KeepConfirmation | null
  readonly busy: boolean
  readonly onStartFusion: () => void
}) {
  if (keep !== null) return <KeepBar keep={keep} busy={busy} />
  if (fuse.active) {
    return <FuseBar fuse={fuse} totalAttempts={totalAttempts} busy={busy} onStart={onStartFusion} />
  }
  return <IdleBar hasFusion={hasFusion} canFuse={canFuse} onFuse={fuse.start} />
}
