import { ChevronDown, ChevronRight, ExternalLink, GitBranch, GitPullRequest } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { DiffCounts } from '@/shared/ui/DiffCounts'
import type { HiveSourceDiffGroup } from '../hooks/useHiveDiffRollup'

interface HiveSourceGroupsListProps {
  readonly groups: readonly HiveSourceDiffGroup[]
  readonly activeGroupId: string | null
  readonly onSelectGroup: (groupId: string | null) => void
  readonly onOpenChangeRequest?: (url: string) => void
}

/**
 * Hairline-divided collapsible source sections in the left navigator when a Queen Session rolls up
 * Worker worktrees and open/draft Linked change requests into `All`.
 */
export function HiveSourceGroupsList({
  groups,
  activeGroupId,
  onSelectGroup,
  onOpenChangeRequest,
}: HiveSourceGroupsListProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  if (groups.length === 0) return null

  const toggleGroup = (id: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="shrink-0 border-t border-border">
      {groups.map((group) => {
        const { source, files } = group
        const isCollapsed = collapsed.has(source.id)
        const ChevIcon = isCollapsed ? ChevronRight : ChevronDown
        const additions = files.reduce((sum, file) => sum + file.additions, 0)
        const deletions = files.reduce((sum, file) => sum + file.deletions, 0)
        const crUrl = source.changeRequest?.identity.url ?? null
        const selected = activeGroupId === source.id

        return (
          <div key={source.id} className="border-t border-border/70 first:border-t-0">
            <div className="flex items-center gap-1 px-2 py-1.5">
              <Button
                variant="unstyled"
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(source.id)}
                className="inline-flex size-4 shrink-0 items-center justify-center rounded text-text-tertiary hover:bg-bg-hover"
              >
                <ChevIcon className="size-3" aria-hidden="true" />
              </Button>
              <Button
                variant="unstyled"
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectGroup(selected ? null : source.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-text-secondary hover:text-text-primary"
              >
                {source.kind === 'remote-cr' ? (
                  <GitPullRequest className="size-3 shrink-0 text-accent" aria-hidden="true" />
                ) : (
                  <GitBranch className="size-3 shrink-0 text-text-tertiary" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{source.label}</span>
                {source.kind === 'local' && source.hasRunningWorker ? (
                  <span
                    title="Worker is running"
                    className="size-1.5 shrink-0 rounded-full bg-progress"
                  />
                ) : null}
                <DiffCounts
                  additions={additions}
                  deletions={deletions}
                  className="shrink-0 font-mono text-xs tabular-nums"
                />
              </Button>
              {crUrl && onOpenChangeRequest ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Open ${source.label}`}
                  title={`Open ${source.label}`}
                  onClick={() => onOpenChangeRequest(crUrl)}
                >
                  <ExternalLink className="size-3" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
            {!isCollapsed ? (
              <div className="px-2 pb-1.5 text-xs text-text-tertiary">
                {files.length} {files.length === 1 ? 'file' : 'files'}
                {source.kind === 'local' && source.hasRunningWorker ? ' · Worker is running' : ''}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
