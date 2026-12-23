import type { ParallelWaggleMember } from '@shared/types/parallel-waggle'
import { Clock } from 'lucide-react'
import type { ReactNode } from 'react'
import { useBackgroundRunStore } from '@/features/chat/state'
import { launchStoppedAtSetup } from '@/features/chat/lib'
import { useSessionSetupState } from '@/features/project-actions'
import { ProviderModelIcon } from '@/features/providers/components'
import { formatDuration, formatElapsed, formatUsd } from '@/shared/lib/format'
import { DiffCounts } from '@/shared/ui/DiffCounts'
import { failureReasonOf } from '../lib/attempt-failure'
import { memberProvider } from '../lib/parallel-waggle-groups'
import { MemberStateGlyph } from './ParallelWaggleGlyphs'

/** The card's first line: provider icon, model, optional variant badge, and trailing status/box. */
export function MemberCardHead({
  member,
  name,
  trailing,
  showVariantBadge = false,
}: {
  readonly member: ParallelWaggleMember
  readonly name: string
  readonly trailing?: ReactNode
  readonly showVariantBadge?: boolean
}) {
  const variantLabel = member.role === 'attempt' ? member.variantLabel : undefined
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ProviderModelIcon
        provider={memberProvider(member)}
        className="size-4 flex-none text-text-secondary"
      />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">
        {name}
      </span>
      {showVariantBadge && variantLabel ? (
        <span className="inline-flex h-4.5 min-w-4.5 flex-none items-center justify-center rounded border border-border bg-bg-tertiary px-1 text-xs font-semibold text-text-secondary">
          {variantLabel}
        </span>
      ) : null}
      {trailing ?? <MemberStateGlyph state={member.state} subject={name} className="ml-auto" />}
    </div>
  )
}

const WAITING_COPY: Partial<Record<ParallelWaggleMember['state'], string>> = {
  preparing: 'Getting its workspace ready…',
  running: 'Working on it…',
  'needs-you': 'Waiting for your answer. Open it to reply.',
  failed: 'Its run failed. Open it to see why.',
  stopped: 'Its run was stopped.',
}

/**
 * Why a failed member did not start, from the launch the window holds for its Session. A launch
 * that stopped at Workspace setup is read against where that setup stands now, from the same
 * state `WorktreeLaunchRow` uses; the Session's setup is read only for that launch.
 */
function useFailureReason(member: ParallelWaggleMember, projectPath: string | null) {
  const launch = useBackgroundRunStore((state) =>
    member.state === 'failed' ? state.worktreeLaunchBySessionId.get(member.sessionId) : undefined,
  )
  const stoppedAtSetup = launch !== undefined && launchStoppedAtSetup(launch)
  const setup = useSessionSetupState(String(member.sessionId), stoppedAtSetup ? projectPath : null)
  return failureReasonOf(launch, setup)
}

/** The start of the member's latest reply, or a line that says why there is none yet. */
export function MemberCardCopy({
  member,
  projectPath,
}: {
  readonly member: ParallelWaggleMember
  /** The group's project folder; null for a group of Chats. */
  readonly projectPath: string | null
}) {
  const failureReason = useFailureReason(member, projectPath)
  const excerpt = member.replyExcerpt?.trim() ?? ''
  const text = excerpt || (failureReason ?? WAITING_COPY[member.state] ?? 'No reply.')
  return (
    <p
      className={
        excerpt
          ? 'm-0 line-clamp-4 text-sm leading-relaxed text-text-secondary'
          : 'm-0 line-clamp-4 text-sm leading-relaxed text-text-tertiary'
      }
    >
      {text}
    </p>
  )
}

function memberTime(member: ParallelWaggleMember, now: number) {
  if (member.durationMs !== null) return formatDuration(member.durationMs)
  if (member.startedAt !== null && (member.state === 'running' || member.state === 'needs-you')) {
    return formatElapsed(now - member.startedAt)
  }
  return null
}

/** Lines and files changed, how long it took, and what it cost. */
export function MemberCardStats({
  member,
  now,
}: {
  readonly member: ParallelWaggleMember
  readonly now: number
}) {
  const time = memberTime(member, now)
  const { diff } = member
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-tertiary">
      {diff === null ? null : (
        <span data-qa="parallel-waggle-card-diff">
          {diff.files === 0 ? (
            'No file changes'
          ) : (
            <>
              <DiffCounts additions={diff.additions} deletions={diff.deletions} />
              {` · ${String(diff.files)} ${diff.files === 1 ? 'file' : 'files'}`}
            </>
          )}
        </span>
      )}
      {time === null ? null : (
        <span className="inline-flex items-center gap-1">
          <Clock aria-hidden="true" className="size-3" />
          {time}
        </span>
      )}
      {member.costUsd === null ? null : <span>{formatUsd(member.costUsd)}</span>}
    </div>
  )
}
