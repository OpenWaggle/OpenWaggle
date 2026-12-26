import { match } from '@openwaggle/ts-match'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/Button'
import type { CodeTabWords } from './code-tab-words'

const SKELETON_BAR = 'animate-pulse rounded bg-bg-secondary motion-reduce:animate-none'
const TREE_SKELETON_WIDTHS = ['w-3/5', 'w-4/5', 'w-2/3', 'w-1/2', 'w-3/4', 'w-2/5'] as const
const PATCH_SKELETON_WIDTHS = [
  'w-2/3',
  'w-1/2',
  'w-5/6',
  'w-3/5',
  'w-2/5',
  'w-3/4',
  'w-1/3',
] as const
const SHORT_COMMIT_LENGTH = 7

/** The file tree while the first page of files is read, its rows at the tree's own height. */
export function CodeTreeSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col py-2">
      {TREE_SKELETON_WIDTHS.map((width) => (
        <div key={width} className="flex h-5.5 items-center px-2">
          <div className={`h-2.5 ${width} ${SKELETON_BAR}`} />
        </div>
      ))}
    </div>
  )
}

/** A patch while it is read: lines of code in the diff's place. */
export function CodePatchSkeleton({ label }: { readonly label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-1 flex-col gap-2 px-4 py-3">
      {PATCH_SKELETON_WIDTHS.map((width) => (
        <div key={width} className={`h-3 ${width} ${SKELETON_BAR}`} />
      ))}
    </div>
  )
}

function retryTime(retryAt: number) {
  return new Date(retryAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function failureSentence(failure: ChangeRequestFailure, what: string, words: CodeTabWords) {
  return match(failure.code)
    .with(
      'not-authenticated',
      () => `OpenWaggle is not signed in to ${words.site}, so it cannot read ${what}.`,
    )
    .with('not-found', () => `${words.site} did not find ${what}.`)
    .with('forbidden', () => `The account OpenWaggle uses cannot read ${what}.`)
    .with('rate-limited', () =>
      failure.retryAt === undefined
        ? `${words.site} is limiting how often OpenWaggle reads.`
        : `${words.site} is limiting how often OpenWaggle reads. Try again after ${retryTime(failure.retryAt)}.`,
    )
    .otherwise(() => `Could not read ${what}.`)
}

/** A note in the middle of a pane, with the actions it offers. */
export function CodeNote({
  children,
  detail,
  actions,
  alert = false,
}: {
  readonly children: ReactNode
  readonly detail?: string
  readonly actions?: ReactNode
  /** A failure, announced as it appears. */
  readonly alert?: boolean
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <div role={alert ? 'alert' : undefined} className="max-w-prose space-y-1">
        <p className="text-sm text-text-primary">{children}</p>
        {detail === undefined || detail.length === 0 ? null : (
          <p className="break-words text-xs text-text-tertiary">{detail}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex flex-wrap justify-center gap-2">{actions}</div>
      )}
    </div>
  )
}

/** A read that failed, in the host's words where ours are generic, with Try again. */
export function CodeReadFailure({
  failure,
  what,
  words,
  onRetry,
  onOpenOnHost,
}: {
  readonly failure: ChangeRequestFailure
  /** What could not be read, as the sentence names it: "the files of this pull request". */
  readonly what: string
  readonly words: CodeTabWords
  readonly onRetry: () => void
  readonly onOpenOnHost: () => void
}) {
  const generic = !['not-authenticated', 'not-found', 'forbidden', 'rate-limited'].includes(
    failure.code,
  )
  return (
    <CodeNote
      alert
      {...(generic ? { detail: failure.message } : {})}
      actions={
        <>
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
          <Button variant="secondary" onClick={onOpenOnHost}>
            Open on {words.site}
          </Button>
        </>
      }
    >
      {failureSentence(failure, what, words)}
    </CodeNote>
  )
}

/** Says the head moved since the tab opened, and moves the tab to it. */
export function NewCommitsBanner({
  words,
  pin,
  onLoad,
}: {
  readonly words: CodeTabWords
  readonly pin: string | null
  readonly onLoad: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-bg-secondary px-3 py-2">
      <p className="min-w-0 flex-1 text-sm text-text-primary">
        This {words.noun} has new commits.
        {pin === null ? null : (
          <span className="text-text-tertiary" title={pin}>
            {' '}
            Showing <span className="font-mono">{pin.slice(0, SHORT_COMMIT_LENGTH)}</span>.
          </span>
        )}
      </p>
      <Button variant="secondary" onClick={onLoad}>
        Load new commits
      </Button>
    </div>
  )
}
