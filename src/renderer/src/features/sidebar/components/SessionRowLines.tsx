import type { SessionSummary } from '@shared/types/session'
import { ChessQueen, PictureInPicture2 } from 'lucide-react'
import type { SessionTitleRenameController } from '@/features/session-title'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { cn } from '@/shared/lib/cn'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { SessionRowChangeRequest } from './SessionRowChangeRequest'
import { SessionRowTitle } from './SessionRowParts'
import { SessionRowSecondLine } from './SessionRowSecondLine'

/**
 * A row's text: the title line, then either the second line ("Detailed rows" on) or, on one line,
 * the description its title control points at (ADR 0093, decisions 13 and 19).
 */
export function SessionRowLines({
  detailed,
  session,
  status,
  isActive,
  rename,
  onSelect,
  lineTwo,
  description,
}: {
  readonly detailed: boolean
  readonly session: SessionSummary
  readonly status: ReturnType<typeof useSessionRowStatus>
  readonly isActive: boolean
  readonly rename: SessionTitleRenameController
  readonly onSelect: () => void
  /** What only the second line shows: the Pinned project and shortcut, and the Hive metadata. */
  readonly lineTwo: {
    readonly projectLabel: string
    readonly shortcutIndex: number | null
    readonly workerAttention: QueenWorkerAttention
    readonly showLineageParent: boolean
  }
  readonly description: { readonly id: string; readonly text: string | undefined }
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <SessionRowTitle
        isActive={isActive}
        isInFlight={status.isInFlight}
        session={session}
        rename={rename}
        onSelect={onSelect}
        {...(detailed
          ? {}
          : {
              trailing: (
                <SessionRowOneLineTail
                  session={session}
                  workerAttention={lineTwo.workerAttention}
                />
              ),
              descriptionId: description.id,
            })}
      />
      {detailed ? (
        <SessionRowSecondLine
          session={session}
          stateLabel={status.stateLabel}
          stateColorVar={status.stateColorVar}
          phaseLabel={status.isInFlight ? status.phase : null}
          projectLabel={lineTwo.projectLabel}
          shortcutIndex={lineTwo.shortcutIndex}
          workerAttention={lineTwo.workerAttention}
          showLineageParent={lineTwo.showLineageParent}
        >
          <SessionRowChangeRequest session={session} detailed />
        </SessionRowSecondLine>
      ) : (
        // `hidden` keeps it off screen and out of the reading order; a reference still reads it.
        <span id={description.id} hidden>
          {description.text ?? ''}
        </span>
      )}
    </span>
  )
}

/**
 * What a one-line Session row shows after its title (ADR 0093, decision 13): a Queen's Worker
 * count, a mark while the Session is popped out, then the compact time. What else the second line
 * carries (state, phase, branch, Git, provenance) is in the row's accessible description instead
 * (`useSessionRowDescription`). The Pinned shortcut's badge is not: it was never read out, and a
 * one-line Pinned row does not show it, though the shortcut still opens the row.
 *
 * Nothing here takes the pointer: the title's stretched hit area lies over it, so a press anywhere
 * on the row opens the Session.
 */
function SessionRowOneLineTail({
  session,
  workerAttention,
}: {
  readonly session: SessionSummary
  readonly workerAttention: QueenWorkerAttention
}) {
  const poppedOut = useIsSessionPoppedOut(session.id)
  return (
    <span
      data-qa="sidebar-row-one-line-tail"
      className="flex flex-none items-center gap-1.5 text-xs text-text-tertiary leading-normal"
    >
      <QueenWorkerCount session={session} attention={workerAttention} />
      {/*
       * A popped-out Session says so on its row (`docs/specs/session-pop-out.md`). One line has no
       * room for the words, so the mark is the Pop out glyph with the words as its name.
       */}
      {poppedOut ? (
        <span
          data-qa="sidebar-row-popped-out"
          role="img"
          aria-label="Popped out"
          title="Popped out"
          className="grid size-3.5 shrink-0 place-items-center text-accent"
        >
          <PictureInPicture2 aria-hidden="true" className="size-3" />
        </span>
      ) : null}
      <span data-qa="sidebar-row-when" className="flex-none tabular-nums">
        {formatCompactRelativeTime(session.updatedAt)}
      </span>
      {/* Last, at the row's edge: the hover actions stop short of it (`data-one-line-glyph`). */}
      <SessionRowChangeRequest session={session} detailed={false} />
    </span>
  )
}

/**
 * A Queen's Workers in one mark: her direct Worker count, or, while some of her hidden Workers need
 * the person, how many do, in the attention colour as the second line's "n need you" is (ADR 0059).
 */
function QueenWorkerCount({
  session,
  attention,
}: {
  readonly session: SessionSummary
  readonly attention: QueenWorkerAttention
}) {
  const lineage = session.lineage
  if (lineage?.role !== 'queen') return null
  const workers = lineage.directWorkerCount
  const needYou = attention.needYou
  const label =
    needYou > 0
      ? `${needYou} ${needYou === 1 ? 'Worker needs' : 'Workers need'} you`
      : `Queen Session with ${workers} direct ${workers === 1 ? 'Worker' : 'Workers'}`
  const count = needYou > 0 ? needYou : workers

  return (
    <span
      data-qa="sidebar-row-worker-count"
      data-attention={needYou > 0 ? 'true' : undefined}
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 tabular-nums',
        needYou > 0 ? 'text-warning' : 'text-text-tertiary',
      )}
    >
      <ChessQueen aria-hidden="true" className="size-3.5" />
      {count > 0 ? <span>{count}</span> : null}
    </span>
  )
}
