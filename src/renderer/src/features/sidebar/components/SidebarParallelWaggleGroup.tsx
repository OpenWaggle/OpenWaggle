import type { SessionId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { useRouterState } from '@tanstack/react-router'
import { ChevronDown, ChevronRight, GitMerge } from 'lucide-react'
import { useState } from 'react'
import {
  GroupStatusGlyph,
  groupProviders,
  groupStatusLabel,
  MemberStateGlyph,
  memberLabels,
  orderedMembers,
  ProviderIconStack,
  useModelName,
  useParallelWaggleNavigation,
} from '@/features/parallel-waggle'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { useSidebarViewStore } from '../state/sidebar-view-store'

interface SidebarParallelWaggleGroupProps {
  readonly group: ParallelWaggleGroupSummary
  /** The Session the main area shows, which opens the group by itself when it is a member. */
  readonly activeSessionId: string | null
  readonly onSelectSession: (id: SessionId) => void
}

function MemberRows({ group, activeSessionId, onSelectSession }: SidebarParallelWaggleGroupProps) {
  const nameOf = useModelName()
  const labels = memberLabels(group, nameOf)
  return (
    <ul aria-label={`${group.title} members`} className="space-y-0.5">
      {orderedMembers(group).map((member) => {
        const label = labels.get(member.id) ?? ''
        const active = String(member.sessionId) === activeSessionId
        return (
          <li key={member.id} className="px-2">
            <Button
              variant="unstyled"
              type="button"
              aria-current={active ? 'true' : undefined}
              data-qa="sidebar-parallel-waggle-member"
              onClick={() => onSelectSession(member.sessionId)}
              className={cn(
                'flex w-full items-center gap-2 rounded-md py-1 pr-2 pl-5 text-left transition-colors',
                active ? 'bg-bg-active' : 'hover:bg-bg-hover',
              )}
            >
              {member.role === 'fusion' ? (
                <GitMerge aria-hidden="true" className="size-3.5 flex-none text-accent" />
              ) : null}
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-sm leading-normal',
                  active ? 'text-text-primary' : 'text-text-secondary',
                )}
              >
                {label}
              </span>
              {member.state === 'done' ? null : (
                <MemberStateGlyph state={member.state} subject={label} />
              )}
              <span className="flex-none text-xs tabular-nums text-text-tertiary">
                {formatCompactRelativeTime(member.startedAt ?? group.createdAt)}
              </span>
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * One Parallel Waggle (ADR 0100) as one row: a merge icon, its title, the providers of its
 * models and its rolled-up status. The row opens the Overview; the chevron lists the Fusions
 * first, then the Attempts, each a Session that opens like the rest. The members have no row of
 * their own elsewhere in the sidebar.
 */
export function SidebarParallelWaggleGroup({
  group,
  activeSessionId,
  onSelectSession,
}: SidebarParallelWaggleGroupProps) {
  const navigation = useParallelWaggleNavigation()
  const onOverview = useRouterState({
    select: (state) => state.location.pathname === `/parallel-waggle/${group.id}`,
  })
  const containsActive = group.members.some(
    (member) => String(member.sessionId) === activeSessionId,
  )
  // Collapsed until the person opens it, but open while one of its members is the open Session.
  const [choice, setChoice] = useState<boolean | null>(null)
  const expanded = choice ?? containsActive
  const Disclosure = expanded ? ChevronDown : ChevronRight
  const status = groupStatusLabel(group.status)

  const isRunning = group.status === 'running'
  const showTint = useSidebarViewStore((state) => state.rowDisplayPrefs.showTint)
  const groupStyle: React.CSSProperties & { '--row-color': string } = {
    '--row-color': 'var(--color-review)',
  }

  return (
    <li data-qa="sidebar-parallel-waggle-group" data-status={group.status}>
      <div
        style={groupStyle}
        className={cn(
          'relative mx-1.5 flex items-center gap-1.5 overflow-hidden rounded-lg border px-2 py-1.5 transition-colors',
          onOverview
            ? 'border-border-light bg-bg-active'
            : 'border-border bg-bg-tertiary/60 hover:border-border-light hover:bg-bg-hover',
        )}
      >
        <Button
          variant="unstyled"
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${group.title}`}
          onClick={() => setChoice(!expanded)}
          className="relative z-10 -mr-0.5 flex size-4 flex-none items-center justify-center rounded text-text-tertiary hover:bg-bg-hover hover:text-text-secondary"
        >
          <Disclosure aria-hidden="true" className="size-3" />
        </Button>
        <GitMerge aria-hidden="true" className="size-3.5 flex-none text-review" />
        <Button
          variant="unstyled"
          type="button"
          aria-current={onOverview ? 'page' : undefined}
          aria-label={`${group.title}, Parallel Waggle, ${status}`}
          onClick={() => void navigation.openOverview(group.id)}
          className="min-w-0 flex-1 truncate text-left text-sm leading-normal font-medium text-text-primary after:absolute after:inset-0 after:content-['']"
        >
          {group.title}
        </Button>
        <ProviderIconStack providers={groupProviders(group)} />
        <GroupStatusGlyph status={group.status} />
        {isRunning && showTint ? (
          <span aria-hidden="true" className="sidebar-card-shimmer" />
        ) : null}
      </div>
      {expanded ? (
        <MemberRows
          group={group}
          activeSessionId={activeSessionId}
          onSelectSession={onSelectSession}
        />
      ) : null}
    </li>
  )
}
