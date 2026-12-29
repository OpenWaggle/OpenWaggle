import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { CircleCheck, CircleDashed, CirclePause, CircleX, Eye, MessageSquare } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { Button } from '@/shared/ui/Button'

/**
 * What the detail lines open in the Change request inspector (#702, story 12): a failed check's
 * log, and the first unresolved thread. Null for a plain link, which nothing reads.
 */
export interface CardPlaceOpeners {
  readonly openCheckLog: (url: string, checkName: string) => void
  readonly openUnresolvedThread: (url: string) => void
}

/** A detail line's link into the inspector: text-sized, underlined on hover like the title. */
const PLACE_LINK_CLASS =
  'inline text-left underline-offset-2 hover:text-text-primary hover:underline'

function count(value: number, one: string, many: string) {
  return `${String(value)} ${value === 1 ? one : many}`
}

function DetailLine({
  icon,
  children,
  title,
}: {
  readonly icon: ReactNode
  readonly children: ReactNode
  readonly title?: string
}) {
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-xs text-text-secondary" title={title}>
      <span aria-hidden="true" className="mt-0.5 flex shrink-0">
        {icon}
      </span>
      {/* Tab into a clamped line's links shows the whole line, so focus never lands on hidden text. */}
      <span className="line-clamp-2 min-w-0 break-words focus-within:line-clamp-none">
        {children}
      </span>
    </p>
  )
}

/** Each failed check's name, a link to its log in the inspector when there is one. */
function FailedCheckNames({
  names,
  openLog,
}: {
  readonly names: readonly string[]
  readonly openLog: ((name: string) => void) | null
}) {
  return (
    <span className="text-text-tertiary">
      {': '}
      {names.map((name, at) => (
        // Two failed jobs can share a name, so a name alone is no key.
        <Fragment key={`${String(at)}:${name}`}>
          {at === 0 ? null : ', '}
          {openLog === null ? (
            name
          ) : (
            <Button
              variant="unstyled"
              aria-description="Opens its log in the inspector"
              onClick={() => openLog(name)}
              className={PLACE_LINK_CLASS}
            >
              {name}
            </Button>
          )}
        </Fragment>
      ))}
    </span>
  )
}

/** Failed checks, with their names once the Session's full links arrived (the summary counts). */
function FailedChecksLine({
  failed,
  checks,
  openLog,
}: {
  readonly failed: number
  readonly checks: LinkedChangeRequestView['checks'] | null
  readonly openLog: ((name: string) => void) | null
}) {
  const names = checks?.failedNames ?? []
  const total = checks === null ? null : checks.failed + checks.passed + checks.pending
  const lead =
    total === null
      ? `${count(failed, 'check', 'checks')} failed`
      : `${String(failed)} of ${count(total, 'check', 'checks')} failed`
  const all = names.join(', ')
  return (
    <DetailLine
      icon={<CircleX className="size-3 text-error-text" />}
      {...(all === '' ? {} : { title: all })}
    >
      {lead}
      {names.length === 0 ? null : <FailedCheckNames names={names} openLog={openLog} />}
    </DetailLine>
  )
}

/** Running checks, or those that wait for a person's approval and how many others still run. */
function PendingChecksLine({ checks }: { readonly checks: LinkedChangeRequestView['checks'] }) {
  const running = checks.pending - checks.waiting
  if (checks.waiting === 0) {
    return (
      <DetailLine icon={<CircleDashed className="size-3 text-progress" />}>
        {`${count(checks.pending, 'check', 'checks')} running`}
      </DetailLine>
    )
  }
  return (
    <DetailLine icon={<CirclePause className="size-3 text-warning" />}>
      {`${count(checks.waiting, 'check', 'checks')} waiting for approval`}
      {running > 0 ? <span className="text-text-tertiary">{`, ${running} running`}</span> : null}
    </DetailLine>
  )
}

/**
 * The checks line: failed, waiting for approval, running or passed; nothing when none ran or none
 * was read. A merged or closed request's failed checks are history, so it says nothing of them.
 */
function ChecksLine({
  request,
  view,
  openLog,
}: {
  readonly request: LinkedChangeRequestGlyph
  readonly view: LinkedChangeRequestView | null
  readonly openLog: ((name: string) => void) | null
}) {
  const checks = view?.checks ?? null
  const live = request.state !== 'merged' && request.state !== 'closed'
  const failed = live ? (checks?.failed ?? request.failedChecks ?? 0) : 0
  if (failed > 0) return <FailedChecksLine failed={failed} checks={checks} openLog={openLog} />
  if (checks?.state === 'pending') return <PendingChecksLine checks={checks} />
  if (checks?.state === 'passing') {
    return (
      <DetailLine icon={<CircleCheck className="size-3 text-success" />}>Checks passed</DetailLine>
    )
  }
  return null
}

/** The unresolved comments, a link to the first unresolved thread when the card can open it. */
function CommentsLine({
  comments,
  openThread,
}: {
  readonly comments: number
  readonly openThread: (() => void) | null
}) {
  const words = count(comments, 'unresolved comment', 'unresolved comments')
  return (
    <DetailLine icon={<MessageSquare className="size-3 text-text-tertiary" />}>
      {openThread === null ? (
        words
      ) : (
        <Button
          variant="unstyled"
          aria-description="Opens the first unresolved thread in the inspector"
          onClick={openThread}
          className={PLACE_LINK_CLASS}
        >
          {words}
        </Button>
      )}
    </DetailLine>
  )
}

/**
 * Failed checks, unresolved comments and the watch, each on its own line when there is one. A
 * failed check's name opens its log, and the comment count the first unresolved thread, in the
 * inspector (`openers`).
 */
export function ChangeRequestCardDetails({
  request,
  view,
  openers,
}: {
  readonly request: LinkedChangeRequestGlyph
  readonly view: LinkedChangeRequestView | null
  readonly openers: CardPlaceOpeners | null
}) {
  const comments = view?.unresolvedCommentCount ?? 0
  const watch = request.watch
  return (
    <>
      <ChecksLine
        request={request}
        view={view}
        openLog={openers === null ? null : (name) => openers.openCheckLog(request.url, name)}
      />
      {comments > 0 ? (
        <CommentsLine
          comments={comments}
          openThread={openers === null ? null : () => openers.openUnresolvedThread(request.url)}
        />
      ) : null}
      {watch === null ? null : (
        <DetailLine icon={<Eye className="size-3 text-text-tertiary" />}>
          {watch.until === 'checks'
            ? 'Watching until checks finish'
            : 'Watching until it merges or closes'}
        </DetailLine>
      )}
    </>
  )
}
