import {
  type SidebarRowDensity,
  type SidebarRowDisplayPrefs,
  useSidebarViewStore,
} from '@/features/sidebar/state'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'

const DENSITY_CARDS: readonly {
  readonly value: SidebarRowDensity
  readonly name: string
  readonly summary: string
}[] = [
  { value: 'oneline', name: 'One-line', summary: '30px · maximum rows visible' },
  { value: 'compact', name: 'Compact Card', summary: '52px · balanced 2-zone card' },
  { value: 'card', name: '3-Zone Card', summary: '68px · full-width title & telemetry' },
]

interface RowSwitchItem {
  readonly key: keyof SidebarRowDisplayPrefs
  readonly label: string
  readonly hint: string
}

const TELEMETRY_SWITCHES: readonly RowSwitchItem[] = [
  {
    key: 'showBranch',
    label: 'Branch and worktree slug',
    hint: 'Show workspace icon and readable branch name on cards.',
  },
  {
    key: 'showWorktreeDiff',
    label: 'Worktree diff delta (+/−)',
    hint: 'Line additions and deletions on isolated worktrees only; omitted on shared checkouts.',
  },
  {
    key: 'showDuration',
    label: 'Live run and last-turn duration',
    hint: 'Ticking elapsed time while active and completion time on unseen Done cards.',
  },
  {
    key: 'showChangeRequest',
    label: 'Linked change request badge',
    hint: 'Request number, state tone, and failing check mark.',
  },
  {
    key: 'showTint',
    label: 'Signal vs. Motion tint and shimmer',
    hint: 'Left-fade tint on sessions needing you and bottom shimmer hairline while running.',
  },
]

const BEHAVIOUR_SWITCHES: readonly RowSwitchItem[] = [
  {
    key: 'autoFoldQuietIdle',
    label: 'Auto-fold quiet idle sessions',
    hint: 'Collapse plain idle rows without change requests, Workers, or diffs to one line.',
  },
  {
    key: 'showMergedCleanupBanner',
    label: 'Merged change-request cleanup banner',
    hint: 'Show a one-click archive strip under projects with idle merged sessions.',
  },
  {
    key: 'autoArchiveMerged',
    label: 'Auto-archive merged idle sessions',
    hint: 'Automatically archive unpinned, inactive idle sessions once their linked request merges.',
  },
]

function DensitySpecimen({ density }: { readonly density: SidebarRowDensity }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-7 w-full flex-col justify-center gap-1 rounded border border-border bg-bg-secondary px-1.5"
    >
      {density === 'card' ? <span className="h-0.5 w-2/5 rounded-full bg-progress" /> : null}
      <span className="h-1 w-4/5 rounded-full bg-text-primary/80" />
      {density === 'oneline' ? null : (
        <span className="h-0.5 w-3/5 rounded-full bg-text-muted/70" />
      )}
    </span>
  )
}

function SwitchCardGroup({
  items,
  prefs,
  onToggle,
}: {
  readonly items: readonly RowSwitchItem[]
  readonly prefs: SidebarRowDisplayPrefs
  readonly onToggle: (key: keyof SidebarRowDisplayPrefs, checked: boolean) => void
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
      {items.map((item, index) => (
        <div
          key={item.key}
          className={cn(
            'flex items-center justify-between gap-4 px-4 py-3',
            index > 0 && 'border-t border-border',
          )}
        >
          <span>
            <span className="block font-medium text-xs text-text-primary">{item.label}</span>
            <span className="mt-0.5 block text-xs text-text-muted">{item.hint}</span>
          </span>
          <ToggleSwitch
            checked={prefs[item.key]}
            onCheckedChange={(checked) => onToggle(item.key, checked)}
            label={item.label}
            size="compact"
          />
        </div>
      ))}
    </div>
  )
}

/**
 * Settings › Appearance › Sidebar Session Rows (ADR 0093, 2026-12-27 amendment).
 * Uses CSS-only specimen cards (docs/agents/design.md) and writes directly to `useSidebarViewStore`.
 */
export function SidebarRowsAppearanceSettings() {
  const rowDensity = useSidebarViewStore((state) => state.rowDensity)
  const setAllRowDensities = useSidebarViewStore((state) => state.setAllRowDensities)
  const prefs = useSidebarViewStore((state) => state.rowDisplayPrefs)
  const setRowDisplayPref = useSidebarViewStore((state) => state.setRowDisplayPref)
  const sharedDensity =
    rowDensity.projects === rowDensity.pinned && rowDensity.projects === rowDensity.chats
      ? rowDensity.projects
      : null

  return (
    <section className="space-y-3" aria-labelledby="sidebar-rows-appearance-heading">
      <div>
        <h3
          id="sidebar-rows-appearance-heading"
          className="text-base font-semibold text-text-primary"
        >
          Sidebar session rows
        </h3>
        <p className="mt-1 text-xs leading-5 text-text-tertiary">
          Choose a default density and which live telemetry appears on session cards. Pinned,
          Projects, and Chats can still override their own style from each section’s Display menu.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {DENSITY_CARDS.map((card) => {
          const active = sharedDensity === card.value
          return (
            <Button
              key={card.value}
              variant="unstyled"
              type="button"
              aria-pressed={active}
              data-qa={`settings-sidebar-density-${card.value}`}
              onClick={() => setAllRowDensities(card.value)}
              className={cn(
                'flex flex-col items-start gap-1.5 rounded-lg border p-2.5 text-left transition-colors',
                active
                  ? 'border-accent bg-accent-fill/10'
                  : 'border-border bg-bg-card hover:border-border-light',
              )}
            >
              <DensitySpecimen density={card.value} />
              <span className="font-semibold text-xs text-text-primary">{card.name}</span>
              <span className="text-xs text-text-muted leading-tight">{card.summary}</span>
            </Button>
          )
        })}
      </div>

      {sharedDensity === null ? (
        <p className="text-xs text-text-muted">
          Sections currently use per-section densities (Projects, Pinned, and Chats). Selecting a
          preset above applies it to all three.
        </p>
      ) : null}

      <SwitchCardGroup items={TELEMETRY_SWITCHES} prefs={prefs} onToggle={setRowDisplayPref} />
      <SwitchCardGroup items={BEHAVIOUR_SWITCHES} prefs={prefs} onToggle={setRowDisplayPref} />
    </section>
  )
}
