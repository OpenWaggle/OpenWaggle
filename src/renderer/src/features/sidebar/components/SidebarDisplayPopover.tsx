import { useNavigate } from '@tanstack/react-router'
import { ArrowUpRight, Check, SlidersHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import type { PanelPlacer } from '@/shared/hooks/useTopLayerPopover'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import type { SidebarRowDensity } from '../constants/sidebar-layout'
import type {
  SidebarDetailedRowsSection,
  SidebarRowDisplayPrefs,
} from '../state/sidebar-view-fields'
import { useSidebarViewStore } from '../state/sidebar-view-store'

const DENSITY_OPTIONS: readonly {
  readonly value: SidebarRowDensity
  readonly label: string
}[] = [
  { value: 'oneline', label: '1-Line' },
  { value: 'compact', label: 'Compact' },
  { value: 'card', label: '3-Zone' },
]

const QUICK_TOGGLES: readonly {
  readonly key: keyof SidebarRowDisplayPrefs
  readonly label: string
}[] = [
  { key: 'autoFoldQuietIdle', label: 'Auto-fold quiet idle' },
  { key: 'showWorktreeDiff', label: 'Worktree diff (+/−)' },
  { key: 'showTint', label: 'Status tint & shimmer' },
]

function DisplayToggleRow({
  label,
  checked,
  onToggle,
}: {
  readonly label: string
  readonly checked: boolean
  readonly onToggle: () => void
}) {
  return (
    <Button
      variant="row"
      size="xs"
      radius="none"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={cn('gap-2 px-3 text-xs', checked ? 'text-text-primary' : 'text-text-secondary')}
    >
      <span className="flex-1 text-left">{label}</span>
      <Check
        aria-hidden="true"
        className={cn(
          'size-3 shrink-0 transition-opacity',
          checked ? 'text-accent opacity-100' : 'opacity-0',
        )}
      />
    </Button>
  )
}

const VIEWPORT_INSET_PX = 8
const SIDEBAR_POPOVER_GAP_PX = 8
const TRIGGER_ALIGN_OFFSET_PX = 4

/**
 * Places a sidebar Display popover immediately outside the sidebar's right edge so sidebar rows
 * stay unobstructed while previewing density and display changes live. Falls back to the
 * trigger's left side when the window is too narrow.
 */
const placeBesideSidebar: PanelPlacer = (panel, trigger) => {
  const anchor = trigger.getBoundingClientRect()
  const bounds = panel.getBoundingClientRect()
  const sidebar = trigger.closest('nav[aria-label="Sidebar"]')
  const rightEdge = sidebar ? sidebar.getBoundingClientRect().right : anchor.right
  const rightLeft = rightEdge + SIDEBAR_POPOVER_GAP_PX
  const maximumTop = Math.max(
    VIEWPORT_INSET_PX,
    window.innerHeight - bounds.height - VIEWPORT_INSET_PX,
  )
  const maximumLeft = Math.max(
    VIEWPORT_INSET_PX,
    window.innerWidth - bounds.width - VIEWPORT_INSET_PX,
  )
  const left =
    rightLeft + bounds.width <= window.innerWidth - VIEWPORT_INSET_PX
      ? rightLeft
      : anchor.left - bounds.width - SIDEBAR_POPOVER_GAP_PX
  const top = Math.max(
    VIEWPORT_INSET_PX,
    Math.min(anchor.top - TRIGGER_ALIGN_OFFSET_PX, maximumTop),
  )
  panel.style.top = `${String(top)}px`
  panel.style.left = `${String(Math.max(VIEWPORT_INSET_PX, Math.min(left, maximumLeft)))}px`
}

/**
 * Deferred Display popover for a sidebar section heading (ADR 0093, 2026-12-27 amendment).
 * Loaded lazily on first click so density controls, toggles, and placement code stay out of the
 * sidebar's first-load chunk.
 */
export function SidebarDisplayPopover({
  section,
  sectionName,
  open,
  onOpenChange,
  trigger,
}: {
  readonly section: SidebarDetailedRowsSection
  readonly sectionName: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly trigger: ReactNode
}) {
  const density = useSidebarViewStore((state) => state.rowDensity[section])
  const setRowDensity = useSidebarViewStore((state) => state.setRowDensity)
  const prefs = useSidebarViewStore((state) => state.rowDisplayPrefs)
  const setRowDisplayPref = useSidebarViewStore((state) => state.setRowDisplayPref)
  const navigate = useNavigate()

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      placement={placeBesideSidebar}
      escapeClipping
      role="dialog"
      className="w-56 py-1 normal-case tracking-normal"
      ariaLabel={`Row display options in ${sectionName}`}
      trigger={trigger}
    >
      <div className="px-3 pt-1.5 pb-1 font-medium text-xs text-text-muted">
        {`${sectionName} layout`}
      </div>

      <div className="px-2.5 pb-1.5">
        <div
          role="group"
          aria-label={`${sectionName} row density`}
          className="grid grid-cols-3 gap-0.5 rounded-md border border-border bg-bg/70 p-0.5"
        >
          {DENSITY_OPTIONS.map((option) => {
            const selected = density === option.value
            return (
              <Button
                key={option.value}
                variant="unstyled"
                type="button"
                aria-pressed={selected}
                data-qa={`sidebar-density-${section}-${option.value}`}
                onClick={() => setRowDensity(section, option.value)}
                className={cn(
                  'rounded px-2 py-1 text-center text-xs transition-colors',
                  selected
                    ? 'bg-bg-active font-medium text-text-primary shadow-xs'
                    : 'text-text-tertiary hover:text-text-primary',
                )}
              >
                {option.label}
              </Button>
            )
          })}
        </div>
      </div>

      <hr className="my-1 border-border-light" />

      <div className="px-3 pt-1 pb-0.5 font-medium text-xs text-text-muted">Display</div>
      {QUICK_TOGGLES.map((item) => (
        <DisplayToggleRow
          key={item.key}
          label={item.label}
          checked={prefs[item.key]}
          onToggle={() => setRowDisplayPref(item.key, !prefs[item.key])}
        />
      ))}

      <hr className="my-1 border-border-light" />

      <Button
        variant="row"
        size="xs"
        radius="none"
        onClick={() => {
          onOpenChange(false)
          void navigate({ to: '/settings/$tab', params: { tab: 'appearance' } })
        }}
        className="gap-2 px-3 text-xs text-text-secondary hover:text-text-primary"
      >
        <SlidersHorizontal aria-hidden="true" className="size-3 shrink-0" />
        <span className="flex-1 text-left">All options in Settings</span>
        <ArrowUpRight aria-hidden="true" className="size-3 shrink-0 text-text-muted" />
      </Button>
    </Popover>
  )
}
