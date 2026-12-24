import { AlertTriangle } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { SESSION_STATUS_ICON } from '../hooks/useSessionRowStatus'
import {
  type SidebarRowState,
  type SidebarStateCount,
  sidebarRowStateIcon,
  sidebarRowStateMeta,
} from '../lib/sidebar-row-state'

export function SidebarStateIcon({
  state,
  className,
}: {
  readonly state: SidebarRowState
  readonly className?: string
}) {
  const iconName = sidebarRowStateIcon(state)
  if (iconName === null) return null
  const Icon = iconName === 'AlertTriangle' ? AlertTriangle : SESSION_STATUS_ICON[iconName]
  if (Icon === undefined) return null
  return <Icon {...(className === undefined ? {} : { className })} />
}

/**
 * A project heading's roll-up.
 *
 * Answers "is there anything in here for me" without expanding the project, which is the
 * whole point of being able to collapse one. Colour is paired with a count and an accessible
 * name, never used alone. A quiet state (Done) keeps its icon's colour on a neutral pip, so a
 * finished session is findable without reading as something that needs a person.
 */
export function SidebarProjectStatusPips({
  counts,
}: {
  readonly counts: readonly SidebarStateCount[]
}) {
  if (counts.length === 0) return null

  return (
    <span className="flex flex-none items-center gap-1">
      {counts.map(({ state, count }) => {
        const meta = sidebarRowStateMeta(state)
        const quiet = meta.tier === 'quiet'
        const pipStyle: React.CSSProperties & {
          '--pip': string
          '--pip-text': string
        } = { '--pip': meta.colorVar, '--pip-text': meta.labelColorVar }

        return (
          <span
            key={state}
            role="img"
            aria-label={`${meta.label}: ${String(count)}`}
            title={`${meta.label}: ${String(count)}`}
            data-qa="sidebar-pip"
            style={pipStyle}
            className={cn(
              'flex items-center gap-1 rounded-full border py-px pr-1.5 pl-1 font-bold text-xs',
              quiet
                ? 'border-border-light text-text-tertiary'
                : 'border-[color-mix(in_srgb,var(--pip)_45%,transparent)] bg-[color-mix(in_srgb,var(--pip)_18%,transparent)] text-(--pip-text)',
            )}
          >
            <span className={cn('grid size-2.5 place-items-center', quiet && 'text-(--pip)')}>
              <SidebarStateIcon state={state} className="size-2.5" />
            </span>
            <span className="tabular-nums">{count}</span>
          </span>
        )
      })}
    </span>
  )
}
