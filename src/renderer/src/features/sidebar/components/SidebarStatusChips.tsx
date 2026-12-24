import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  type SidebarRowState,
  type SidebarStateCount,
  sidebarRowStateMeta,
} from '../lib/sidebar-row-state'
import { SidebarStateIcon } from './SidebarProjectStatusPips'

/**
 * State chips across the sidebar's listed Sessions, in the State strip above Settings (ADR 0093,
 * decision 12 and 2026-12-24 amendment).
 *
 * They exist so a state can be reached without hunting through collapsed projects: one click opens
 * Sidebar search limited to the listed rows in that state, with the field focused so typing
 * narrows the list. The same chip again or Escape brings the sections back. Counts cover only the
 * rows the sidebar lists, so hidden Workers never inflate a chip, and every chip's count matches
 * the list it opens.
 */
export function SidebarStatusChips({
  counts,
  activeState,
  onToggle,
}: {
  readonly counts: readonly SidebarStateCount[]
  readonly activeState: SidebarRowState | null
  readonly onToggle: (state: SidebarRowState) => void
}) {
  /*
   * The active chip stays even when nothing is in its state any more.
   *
   * Chips are otherwise a summary of what is happening, so a state with no sessions has no chip.
   * Opening the last Done session marks it visited, which reads as idle; keeping the active chip
   * at zero explains the empty list and keeps the toggle back to the sections on screen.
   */
  const shown =
    activeState !== null && !counts.some(({ state }) => state === activeState)
      ? [...counts, { state: activeState, count: 0 }]
      : counts

  if (shown.length === 0) return null

  return (
    <div data-qa="sidebar-state-strip" className="shrink-0 border-t border-border pt-2">
      <fieldset
        aria-label="Show sessions by state"
        data-qa="sidebar-chips"
        className="flex flex-none flex-wrap gap-1 px-2.5 pb-2"
      >
        {shown.map(({ state, count }) => {
          const meta = sidebarRowStateMeta(state)
          const isActive = activeState === state
          /*
           * Two variables, not one. The tint and the border come from the role; the text comes from
           * the label role, because a chip tints its own background from the same hue and painting
           * text with the icon colour measured 3.76:1 on the active chip.
           */
          const chipStyle: React.CSSProperties & {
            '--chip': string
            '--chip-text': string
          } = { '--chip': meta.colorVar, '--chip-text': meta.labelColorVar }

          return (
            <Button
              key={state}
              variant="unstyled"
              type="button"
              aria-pressed={isActive}
              // One name whether or not it is pressed; aria-pressed says which.
              aria-label={`Show sessions: ${meta.label}, ${String(count)}`}
              onClick={() => onToggle(state)}
              data-qa="sidebar-chip"
              style={chipStyle}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded-full border px-2.5 font-semibold text-xs transition-colors',
                isActive
                  ? 'border-[color-mix(in_srgb,var(--chip)_60%,transparent)] bg-[color-mix(in_srgb,var(--chip)_16%,transparent)] text-(--chip-text)'
                  : 'border-border-light bg-bg text-text-tertiary hover:border-text-muted hover:text-text-primary',
              )}
            >
              <SidebarStateIcon state={state} className="size-2.5" />
              {meta.shortLabel}
              <span className="tabular-nums opacity-80">{count}</span>
            </Button>
          )
        })}
      </fieldset>
    </div>
  )
}
