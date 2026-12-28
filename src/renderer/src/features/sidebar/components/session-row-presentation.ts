import { cn } from '@/shared/lib/cn'
import type { SidebarRowDensity } from '../constants/sidebar-layout'
import type { SessionRowHighlight } from './SessionListItem'
import type { SessionPinnedRowState } from './SessionRowPinControls'

const HIVE_HOME_TITLE = 'A Worker of this Queen’s Hive is open'

export function resolvePinnedMeta(pinnedRow: SessionPinnedRowState | undefined) {
  if (pinnedRow === undefined) {
    return {
      isPinnedRow: false,
      projectLabel: '',
      shortcutIndex: null,
      draggable: false,
      onMoveUp: null,
      onMoveDown: null,
    }
  }
  return {
    isPinnedRow: true,
    projectLabel: pinnedRow.projectLabel,
    shortcutIndex: pinnedRow.shortcutIndex,
    draggable: pinnedRow.draggable,
    onMoveUp: pinnedRow.onMoveUp,
    onMoveDown: pinnedRow.onMoveDown,
  }
}

function cardSurfaceClass(input: {
  readonly highlight: SessionRowHighlight
  readonly density: SidebarRowDensity
  readonly isAttention: boolean
  readonly showTint: boolean
}) {
  const { highlight, density, isAttention, showTint } = input
  if (highlight === 'active') {
    return cn(
      'mx-1.5 rounded-lg border border-border-light bg-bg-active px-2.5 py-1.5',
      density === 'compact' && 'py-1',
    )
  }
  if (highlight === 'hive-home') {
    return cn(
      'mx-1.5 rounded-lg border border-border-light bg-bg-active px-2.5 py-1.5 ring-1 ring-border-light ring-inset',
      density === 'compact' && 'py-1',
    )
  }
  return cn(
    'mx-1.5 rounded-lg border px-2.5 py-1.5',
    density === 'compact' && 'py-1',
    isAttention && showTint
      ? 'sidebar-card-needs-me'
      : 'border-border bg-bg-tertiary/60 hover:border-border-light hover:bg-bg-hover',
    isAttention && !showTint ? 'shadow-[inset_2.5px_0_0_var(--row-color)]' : null,
  )
}

function oneLineSurfaceClass(input: {
  readonly highlight: SessionRowHighlight
  readonly isAttention: boolean
  readonly showTint: boolean
}) {
  const { highlight, isAttention, showTint } = input
  if (highlight === 'active') return 'mx-1 rounded-md bg-bg-active px-2 py-1.5'
  if (highlight === 'hive-home') {
    return 'mx-1 rounded-md bg-bg-active px-2 py-1.5 ring-1 ring-border-light ring-inset'
  }
  return cn(
    'mx-1 rounded-md px-2 py-1.5',
    isAttention && showTint ? 'sidebar-card-needs-me' : 'hover:bg-bg-hover',
    isAttention && !showTint ? 'shadow-[inset_2.5px_0_0_var(--row-color)]' : null,
  )
}

export function resolveSessionRowPresentation(input: {
  readonly highlight: SessionRowHighlight
  readonly rowDescription: string
  readonly density: SidebarRowDensity
  readonly foldedIdle: boolean
  readonly isAttention: boolean
  readonly showTint: boolean
}) {
  const isCardSurface = input.density !== 'oneline' && !input.foldedIdle
  const isHiveHome = input.highlight === 'hive-home'
  return {
    className: isCardSurface ? cardSurfaceClass(input) : oneLineSurfaceClass(input),
    title:
      isHiveHome && input.rowDescription !== ''
        ? `${input.rowDescription} — ${HIVE_HOME_TITLE}`
        : isHiveHome
          ? HIVE_HOME_TITLE
          : input.rowDescription,
    testId: isHiveHome ? 'sidebar-session-row-hive-home' : 'sidebar-session-row',
  }
}
