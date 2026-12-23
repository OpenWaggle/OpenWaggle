import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { ArrowLeft, Check, GitMerge } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useModelName } from '../hooks/useModelName'
import { useParallelWaggleNavigation } from '../hooks/useParallelWaggleNavigation'
import { memberLabels } from '../lib/member-labels'
import { isFusion, memberOfSession, orderedMembers } from '../lib/parallel-waggle-groups'

/**
 * The strip under a member Session's header: Overview, the Fusion(s) and each Attempt, one click
 * apart, and "Keep this", which opens the Overview's Keep confirmation for this member.
 */
export function ParallelWaggleMemberStrip({
  group,
  sessionId,
}: {
  readonly group: ParallelWaggleGroupSummary
  readonly sessionId: string
}) {
  const nameOf = useModelName()
  const navigation = useParallelWaggleNavigation()
  const labels = memberLabels(group, nameOf)
  const current = memberOfSession(group, sessionId)

  return (
    <nav
      aria-label="Parallel Waggle members"
      data-qa="parallel-waggle-member-strip"
      className="flex min-w-0 flex-none items-center gap-1 border-b border-border bg-bg px-4 py-1.5"
    >
      <Button
        variant="ghost"
        size="xs"
        leftIcon={<ArrowLeft aria-hidden="true" className="size-3.5" />}
        onClick={() => void navigation.openOverview(group.id)}
      >
        Overview
      </Button>
      <span aria-hidden="true" className="mx-1 h-4 w-px flex-none bg-border" />
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {orderedMembers(group).map((member) => {
          const active = member.id === current?.id
          return (
            <Button
              key={member.id}
              variant="unstyled"
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex-none gap-1.5 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap',
                active
                  ? 'bg-bg-active text-text-primary'
                  : 'text-text-tertiary hover:bg-bg-hover hover:text-text-secondary',
              )}
              onClick={() => void navigation.openSession(String(member.sessionId))}
            >
              {isFusion(member) ? (
                <GitMerge aria-hidden="true" className="size-3.5 text-accent" />
              ) : null}
              {labels.get(member.id)}
            </Button>
          )
        })}
      </div>
      {current === undefined ? null : (
        <Button
          variant="secondary"
          size="xs"
          className="ml-auto"
          leftIcon={<Check aria-hidden="true" className="size-3.5" />}
          onClick={() => void navigation.openOverview(group.id, current.id)}
        >
          Keep this
        </Button>
      )}
    </nav>
  )
}
